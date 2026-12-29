/**
 * Contract tests for page & thread question inventories, canonical values,
 * revision/restatement survival, task gates, discussion attribution, listing
 * rows, and form-submitting widget questions (`server/records/questions.ts`,
 * `server/serving/served-page.ts`, `server/serving/listing-publisher.ts`,
 * `server/source/reading.ts`).
 */
import { assert, describe, test } from "@effect/vitest";
import { Result } from "effect";
import type { ServedBrowser, ServedThread, ServedView } from "../serving/served-state";
import {
  questionRows as listingQuestionRows,
  unreadThreadHeaders,
} from "../serving/listing-publisher";
import { buildBrowserState } from "../serving/served-page";
import { type SourceDocument, parseSourceDocument } from "../source/html";
import {
  type SourceReading,
  askingIds,
  createSourceReading,
  questionSources,
} from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  type RegistryObject,
} from "../source/registry";
import { workState } from "./activity";
import { admitEvent, createMemoryPageView } from "./admission";
import { type EventRecord, toEventRecord } from "./events";
import { pageReading, replaced } from "./projection";
import type { ServedQuestion } from "./served-readings";
import { answered, collection } from "./standing";
import { UNCLAIMED, leafPage, loadComposedRegistry } from "./test-helpers";

type Command = Readonly<Record<string, unknown>>;

const NOW = "2026-09-19T12:00:00+00:00";

const defaultLayer = await loadComposedRegistry([]);
const playgroundLayer = await loadComposedRegistry(["playground"]);

const optionsMarkup = (attrs = "", idPrefix = ""): string =>
  `<lf-options id="${idPrefix}choice"${attrs ? ` ${attrs}` : ""}>` +
  `<lf-option id="${idPrefix}a">A</lf-option>` +
  `<lf-option id="${idPrefix}b">B</lf-option></lf-options>`;

const optionsPage = (attrs = "", context?: string): string => {
  const options = optionsMarkup(attrs);
  const content =
    context !== undefined
      ? `<lf-group id="${context}" label="Which route?"><h2 id="${context}-h">Which route?</h2>${options}</lf-group>`
      : options;
  return leafPage("Questions", content);
};

const choose = (
  value: ReadonlyArray<string>,
  isAnswered = true,
  extra: Command = {},
): Command => ({
  kind: "action",
  widget: "choice",
  verb: "choose",
  detail: { value },
  answered: isAnswered,
  ...extra,
});

const foldEvents = (
  documents: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Command> = [],
  registry: ComposedRegistry = defaultLayer,
) => {
  const entries: ReadonlyArray<readonly [number, string]> =
    typeof documents === "string"
      ? [[1, documents]]
      : Object.entries(documents).map(([rev, html]) => [Number(rev), html]);
  const parsed = new Map<number, SourceDocument>(
    entries.map(([rev, html]) => [rev, parseSourceDocument(html)]),
  );
  const sortedRevs = [...parsed.keys()].sort((a, b) => a - b);
  const fullRegistry: ComposedRegistry = {
    ...registry,
    $layer: { packages: [], identity: "0".repeat(16) },
  };
  const view = createMemoryPageView({
    revisions: new Map(
      sortedRevs.map((rev) => [
        rev,
        createSourceReading(parsed.get(rev)!, fullRegistry),
      ]),
    ),
  });
  const kinds = fullRegistry.$events.kinds;
  const log: Array<EventRecord> = [];
  const pending = sortedRevs.slice(1);

  const activate = (through: number): void => {
    while (pending.length > 0 && pending[0]! <= through) {
      const rev = pending.shift()!;
      const prev = sortedRevs.findLast((r) => r < rev)!;
      log.push(
        toEventRecord({
          id: `r${rev}`,
          seq: log.length + 1,
          ts: NOW,
          author: "page",
          kind: "activation",
          attention: false,
          revision: rev,
          activation: `r${rev}-${"0".repeat(16)}`,
          replaced: replaced(
            pageReading(
              createSourceReading(parsed.get(prev)!, fullRegistry),
              log,
              prev,
            ),
            createSourceReading(parsed.get(rev)!, fullRegistry),
          ),
        }),
      );
    }
  };

  for (let i = 0; i < commands.length; i++) {
    const command = commands[i]!;
    const kind = typeof command["kind"] === "string" ? command["kind"] : "";
    const props = (kinds[kind]?.record?.["properties"] ?? {}) as Record<
      string,
      unknown
    >;
    activate(typeof command["revision"] === "number" ? command["revision"] : 1);
    const stamped: Record<string, unknown> = {
      id: `e${i + 1}`,
      ts: NOW,
      author: "user",
      ...(Object.hasOwn(props, "revision") ? { revision: 1 } : {}),
      ...command,
    };
    const admitted = admitEvent(view, log, stamped, { now: NOW });
    if (Result.isFailure(admitted)) {
      throw new Error(
        `Command ${i + 1} refused (${admitted.failure.findings?.[0]?.code ?? "refused"}): ${admitted.failure.message}`,
      );
    }
    log.push(admitted.success);
  }

  const activeRevision = sortedRevs[sortedRevs.length - 1]!;
  activate(activeRevision);
  const readings = new Map<number, SourceReading>(
    sortedRevs.map((rev) => [rev, createSourceReading(parsed.get(rev)!, fullRegistry)]),
  );
  return { events: log, readings, activeRevision };
};

const foldReading = (
  documents: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Command> = [],
  options?: { readonly registry?: ComposedRegistry; readonly viewRevision?: number },
): ServedBrowser => {
  const { events, readings, activeRevision } = foldEvents(
    documents,
    commands,
    options?.registry,
  );
  const work = workState(
    "page",
    events,
    readings.get(activeRevision)!,
    activeRevision,
    UNCLAIMED,
    NOW,
  );
  const wanted = new Set<number>([activeRevision]);
  if (options?.viewRevision !== undefined) wanted.add(options.viewRevision);
  const viewed = new Map(
    [...readings].map(([rev, reading]) => [
      rev,
      { reading, artifact: { resources: new Map() } },
    ]),
  );
  return buildBrowserState(viewed, events, activeRevision, wanted, work);
};

const viewOf = (browser: ServedBrowser, revision = 1): ServedView =>
  browser.views[String(revision)]!;

const onlyView = (browser: ServedBrowser): ServedView => {
  const views = Object.values(browser.views);
  assert.strictEqual(views.length, 1);
  return views[0]!;
};

const pageQuestions = (browser: ServedBrowser, revision = 1) =>
  collection(viewOf(browser, revision).questions.filter((q) => q.thread === null));

const threadQuestions = (browser: ServedBrowser) =>
  collection(onlyView(browser).questions.filter((q) => q.thread !== null));

const threadsById = (browser: ServedBrowser): ReadonlyMap<string, ServedThread> =>
  new Map(onlyView(browser).thread.threads.map((t) => [t.id, t]));

const lists = (
  browser: ServedBrowser,
): readonly [ReadonlyArray<string>, ReadonlyArray<string>, ReadonlyArray<string>] => {
  const view = viewOf(browser, 1);
  return [
    view.work_lists.questions.map((row) => row.id).sort(),
    view.work_lists.tasks.map((row) => row.id).sort(),
    view.questions
      .filter((item) => item.state === "waiting" && item.next_actor === "agent")
      .map((item) => item.id)
      .sort(),
  ];
};

const answeredInWords = (...later: ReadonlyArray<Command>): ReadonlyArray<Command> => [
  { kind: "comment", id: "t", text: "Schedule it." },
  {
    kind: "reply",
    id: "asking",
    author: "agent",
    parent: "t",
    responds: "t",
    text: "Weekly or daily?",
    question: true,
  },
  ...later,
];

const reopenedInWords = (...later: ReadonlyArray<Command>): ReadonlyArray<Command> =>
  answeredInWords(
    { kind: "reply", id: "r", parent: "t", text: "What's the difference?" },
    {
      kind: "reply",
      id: "again",
      author: "agent",
      parent: "r",
      responds: "r",
      text: "Daily costs more. Weekly or daily?",
      question: ["message:asking"],
    },
    ...later,
  );

const FRAMED = leafPage(
  "Questions",
  '<p id="intro">Context.</p><section id="case"><p>Two weeks of work.</p>' +
    '<lf-group id="frame" label="Two routes"><h2 id="head">Two routes</h2><div id="first">' +
    optionsMarkup() +
    "</div>" +
    optionsMarkup("", "y-") +
    optionsMarkup("settled", "shown-") +
    "</lf-group></section>",
);

const signoffRegistry = (): ComposedRegistry => ({
  ...structuredClone(defaultLayer),
  "lf-signoff": {
    attributes: { required: ["id"] },
    content: "members",
    verbs: {
      decide: {
        unit: "step",
        detail: {
          type: "object",
          properties: {
            step: { type: "string" },
            outcome: { enum: ["signed", "returned"] },
          },
          required: ["step", "outcome"],
          additionalProperties: false,
        },
      },
    },
    question: { answer: "decide" },
  },
  "lf-signoff-step": {
    attributes: { required: ["id"] },
    content: "markup",
    owners: ["lf-signoff"],
  },
});

const signoffPage = (
  steps: ReadonlyArray<string>,
  restated: ReadonlyArray<string> = [],
): string =>
  leafPage(
    "Release",
    '<lf-signoff id="release">' +
      steps
        .map(
          (step) =>
            `<lf-signoff-step id="${step}"${restated.includes(step) ? " restated" : ""}>${step}</lf-signoff-step>`,
        )
        .join("") +
      "</lf-signoff>",
  );

const decided = (
  step: string,
  isAnswered: boolean,
  outcome: "signed" | "returned" = "signed",
): Command => ({
  kind: "action",
  widget: "release",
  verb: "decide",
  detail: { step, outcome },
  answered: isAnswered,
});

const valueAskRegistry = (
  attr: string,
  valueType: "boolean" | ReadonlyArray<string> = "boolean",
): ComposedRegistry => ({
  ...structuredClone(defaultLayer),
  "lf-value-ask": {
    attributes: {
      properties: {
        active: { type: "boolean" },
        value: { type: valueType },
        chosen: { type: "boolean" },
      },
      required: ["id"],
    },
    content: "none",
    question: { when: { active: [true] }, answer: "set" },
    verbs: { set: { unit: "widget", record: { kind: "value", attr } } },
  },
});

describe("records/questions", () => {
  test("context changes prompt target without changing question identity or value", () => {
    const browser = foldReading({ 1: optionsPage(), 2: optionsPage("", "evidence") }, [
      choose(["a"]),
    ]);
    const [item] = pageQuestions(browser, 2).all;
    assert.deepStrictEqual([item!.id, item!.source.id], ["widget:choice", "choice"]);
    assert.deepStrictEqual(item!.prompt, { text: "Which route?", target: "evidence" });
    assert.deepStrictEqual(item!.answer?.value, ["a"]);
    assert.isTrue(answered(item!));
  });

  test("a decision is independent and survives revision until restated", () => {
    const permit =
      '<lf-options id="permit"><lf-option id="publish">Publish</lf-option>' +
      '<lf-option id="hold">Keep it private</lf-option></lf-options>';
    const doc = leafPage("Permission", permit + optionsMarkup());
    const approved = choose(["publish"], true, { id: "approval", widget: "permit" });

    const initial = foldReading(doc, [approved]);
    const initialItems = new Map(pageQuestions(initial).all.map((q) => [q.id, q]));
    assert.isTrue(answered(initialItems.get("widget:permit")!));
    assert.strictEqual(
      initialItems.get("widget:permit")?.answer?.event?.id,
      "approval",
    );
    assert.strictEqual(initialItems.get("widget:choice")?.state, "waiting");
    assert.isTrue(
      viewOf(initial).work_lists.tasks.some((item) => item.id === "approval"),
    );

    // Explicit `task_status` `done` settles the agent's update while the log keeps the pick.
    const revised = doc.replace("Permission", "Permission and progress");
    const stamp: Command = {
      kind: "version",
      author: "agent",
      version: 1,
      revision: 2,
      text: "Published the report.",
    };
    const settled: Command = {
      kind: "task_status",
      author: "agent",
      item: "approval",
      state: "done",
    };
    const doneState = foldReading({ 1: doc, 2: revised }, [approved, stamp, settled]);
    assert.isTrue(
      answered(pageQuestions(doneState, 2).all.find((q) => q.id === "widget:permit")!),
    );
    assert.deepStrictEqual(viewOf(doneState, 2).work_lists.tasks, []);

    // Undo reopens the decision.
    const undone = foldReading(doc, [
      approved,
      { kind: "undo", undoes: "approval", answered: false },
    ]);
    assert.strictEqual(
      pageQuestions(undone).all.find((q) => q.id === "widget:permit")?.state,
      "waiting",
    );

    // Restating asks again, so the new version carries no pick.
    const changed = doc.replace('id="permit"', 'id="permit" restated');
    const restated = foldReading({ 1: doc, 2: changed }, [
      approved,
      { ...stamp, restated: ["permit"] },
    ]);
    assert.strictEqual(
      pageQuestions(restated, 2).all.find((q) => q.id === "widget:permit")?.state,
      "waiting",
    );
  });

  test("questions name their exact owning message without conflating thread identity", () => {
    const browser = foldReading(optionsPage(), [
      { kind: "version", id: "stamp", author: "agent", version: 1, text: "Ready" },
      {
        kind: "comment",
        id: "thread",
        author: "agent",
        text: `Choose the first route.\n\n${optionsMarkup("", "root-")}`,
      },
      {
        kind: "reply",
        id: "later",
        author: "agent",
        parent: "thread",
        text: `Choose the later route too.\n\n${optionsMarkup("", "later-")}`,
      },
      {
        kind: "comment",
        id: "prompt",
        author: "agent",
        text: "Is this useful?",
        question: true,
      },
    ]);
    const inventory = Object.fromEntries(
      [...pageQuestions(browser).all, ...threadQuestions(browser).all].map((q) => [
        q.id,
        [q.thread, q.message],
      ]),
    );
    assert.deepStrictEqual(inventory, {
      "widget:choice": [null, null],
      "widget:root-choice": ["thread", "thread"],
      "widget:later-choice": ["thread", "later"],
      "message:prompt": ["prompt", "prompt"],
    });
  });

  test("an edit moves what its message asks", () => {
    const browser = foldReading(optionsPage(), [
      {
        kind: "comment",
        id: "thread",
        author: "agent",
        text: `Choose a route.\n\n${optionsMarkup("", "root-")}`,
      },
      { kind: "comment", id: "plain", author: "agent", text: "Which store?" },
      {
        kind: "edit",
        id: "withdraw",
        author: "agent",
        agent: "Claude",
        session: "s1",
        message: "thread",
        text: "Withdrawn: the later thread asks instead.",
      },
      {
        kind: "edit",
        id: "ask",
        author: "agent",
        agent: "Claude",
        session: "s1",
        message: "plain",
        text: `Which store?\n\n${optionsMarkup("", "store-")}`,
      },
    ]);
    assert.deepStrictEqual(
      Object.fromEntries(threadQuestions(browser).all.map((q) => [q.id, q.message])),
      { "widget:store-choice": "plain" },
    );
    assert.deepStrictEqual(
      Object.fromEntries(
        [...threadsById(browser).values()].flatMap((thread) =>
          thread.msgs.map((message) => [message.id, message.html === true]),
        ),
      ),
      { thread: false, plain: true },
    );
  });

  test("partial and completed empty values are distinct from no answer and undo reopens", () => {
    const doc = optionsPage("multiple");
    assert.isNull(pageQuestions(foldReading(doc)).all[0]!.answer);

    const events: Array<Command> = [choose([], false)];
    const [partial] = pageQuestions(foldReading(doc, events)).all;
    assert.deepStrictEqual([partial!.state, partial!.answer?.value], ["waiting", []]);

    events.push({
      kind: "action",
      widget: "choice",
      verb: "answer",
      detail: {},
      answered: true,
    });
    const [completed] = pageQuestions(foldReading(doc, events)).all;
    assert.isTrue(answered(completed!));
    assert.deepStrictEqual(completed!.answer?.value, []);
    assert.strictEqual(completed!.answer?.event?.id, "e2");

    events.push({ kind: "undo", undoes: "e2", answered: false });
    const [reopened] = pageQuestions(foldReading(doc, events)).all;
    assert.deepStrictEqual([reopened!.state, reopened!.answer?.value], ["waiting", []]);
  });

  test("a widget never asked is absent, one that stops asking withdraws, and an earlier exhibit never asked", () => {
    assert.deepStrictEqual(pageQuestions(foldReading(optionsPage("settled"))).all, []);

    const [withdrawn] = pageQuestions(
      foldReading({ 1: optionsPage(), 2: optionsPage("settled") }),
      2,
    ).all;
    assert.deepStrictEqual(
      [withdrawn!.state, withdrawn!.outcome, withdrawn!.answer, withdrawn!.next_actor],
      ["ended", "dropped", null, null],
    );

    const restating: Command = {
      kind: "version",
      author: "agent",
      version: 1,
      revision: 2,
      text: "Reworded the question.",
      restated: ["choice"],
    };
    assert.deepStrictEqual(
      pageQuestions(
        foldReading({ 1: optionsPage(), 2: optionsPage("settled restated") }, [
          restating,
        ]),
        2,
      ).all,
      [],
    );

    const [outlived] = pageQuestions(
      foldReading({
        1: optionsPage(),
        2: leafPage("Questions", "<p>Elsewhere.</p>"),
        3: optionsPage("settled"),
      }),
      3,
    ).all;
    assert.deepStrictEqual(
      [outlived!.id, outlived!.state, outlived!.outcome],
      ["widget:choice", "ended", "dropped"],
    );

    const shown = leafPage(
      "Questions",
      `<lf-sample id="kit" label="Kit">${optionsMarkup()}</lf-sample>`,
    );
    assert.deepStrictEqual(
      pageQuestions(foldReading({ 1: shown, 2: optionsPage("settled") }), 2).all,
      [],
    );
  });

  test("a pick on a settled question the page never asked, or asked afresh as it settled, wakes the agent", () => {
    const heard = (
      docs: string | Readonly<Record<number, string>>,
      revision: number,
      ...commands: ReadonlyArray<Command>
    ) => {
      const { events } = foldEvents(docs, commands);
      const browser = foldReading(docs, commands);
      return {
        attention: events.at(-1)!.attention,
        questions: pageQuestions(browser, revision).all.map((item) => [
          item.outcome,
          item.next_actor,
          item.answer?.value,
        ]),
        tasks: viewOf(browser, revision).work_lists.tasks.map((row) => row.id),
      };
    };
    const picked = {
      attention: true,
      questions: [["done", null, ["b"]]],
      tasks: ["pick"],
    };

    const pick = choose(["b"], true, { id: "pick" });
    assert.deepStrictEqual(heard(optionsPage("settled"), 1, pick), picked);
    const restating: Command = {
      kind: "version",
      author: "agent",
      version: 1,
      revision: 2,
      text: "Settled it.",
      restated: ["choice"],
    };
    assert.deepStrictEqual(
      heard({ 1: optionsPage(), 2: optionsPage("settled restated") }, 2, restating, {
        ...pick,
        revision: 2,
      }),
      picked,
    );

    // A tick that isn't an answer yet, and a pick in an interactive sample.
    const silent = { attention: false, questions: [], tasks: [] };
    assert.deepStrictEqual(
      heard(optionsPage("settled multiple"), 1, choose(["b"], false)),
      silent,
    );
    const exhibit = `<lf-sample id="kit" label="Kit" interactive>${optionsMarkup("settled")}</lf-sample>`;
    assert.deepStrictEqual(heard(leafPage("Kit", exhibit), 1, pick), silent);
    // A widget that asks only where its author says so was offered, not asked.
    assert.deepStrictEqual(
      heard(leafPage("Note", '<lf-draft id="note"><pre>Hi.</pre></lf-draft>'), 1, {
        kind: "action",
        widget: "note",
        verb: "edit",
        detail: { value: "Hello." },
        answered: true,
      }),
      silent,
    );
  });

  test("a view reads what earlier versions asked from the log", () => {
    const readings = new Map<number, SourceReading>(
      [1, 2, 3, 4].map((rev) => [
        rev,
        createSourceReading(
          parseSourceDocument(optionsPage(rev === 2 ? "" : "settled")),
          defaultLayer,
        ),
      ]),
    );
    const events: ReadonlyArray<EventRecord> = [2, 3, 4].map((rev) =>
      toEventRecord({
        id: `r${rev}`,
        seq: rev - 1,
        ts: NOW,
        author: "page",
        kind: "activation",
        attention: false,
        revision: rev,
        activation: `r${rev}-${"0".repeat(16)}`,
        replaced: replaced(
          pageReading(readings.get(rev - 1)!, [], rev - 1),
          readings.get(rev)!,
        ),
      }),
    );
    const work = workState("page", events, readings.get(4)!, 4, UNCLAIMED, NOW);
    const browser = buildBrowserState(
      new Map([
        [3, { reading: readings.get(3)!, artifact: { resources: new Map() } }],
        [4, { reading: readings.get(4)!, artifact: { resources: new Map() } }],
      ]),
      events,
      4,
      new Set([3, 4]),
      work,
    );
    for (const rev of [3, 4]) {
      const [item] = pageQuestions(browser, rev).all;
      assert.deepStrictEqual(
        [item!.id, item!.state, item!.outcome],
        ["widget:choice", "ended", "dropped"],
      );
    }
  });

  test("a pinned view reads its threads under its own registry", () => {
    const earlier = valueAskRegistry("value");
    const later = valueAskRegistry("chosen");
    const doc = leafPage("Value", '<p id="p">Notes.</p>');
    const { events } = foldEvents(
      doc,
      [
        {
          kind: "comment",
          author: "agent",
          text: 'Ship it?\n\n<lf-value-ask id="typed" active></lf-value-ask>',
        },
        {
          kind: "action",
          widget: "typed",
          verb: "set",
          detail: { value: true },
          answered: true,
        },
      ],
      later,
    );
    const parsed = parseSourceDocument(doc);
    const readings = new Map<number, SourceReading>([
      [1, createSourceReading(parsed, earlier)],
      [2, createSourceReading(parsed, later)],
    ]);
    const work = workState("page", events, readings.get(2)!, 2, UNCLAIMED, NOW);
    const browser = buildBrowserState(
      new Map(
        [...readings].map(([rev, reading]) => [
          rev,
          { reading, artifact: { resources: new Map() } },
        ]),
      ),
      events,
      2,
      new Set([1, 2]),
      work,
    );

    const read = (rev: number) => {
      const view = viewOf(browser, rev);
      const [thread] = view.thread.threads;
      const [item] = view.questions.filter(
        (q) => q.thread !== null && q.source.kind === "widget",
      );
      return {
        entries: view.thread.projection.entries.map((entry) => entry.event.id),
        question: [item!.id, item!.state, item!.outcome],
        leading: thread!.leading,
        workListQuestions: view.work_lists.questions.map((row) => row.id),
      };
    };

    assert.deepStrictEqual(read(2), {
      entries: [events[1]!.id],
      question: ["widget:typed", "ended", "done"],
      leading: events[1]!.id,
      workListQuestions: [],
    });
    assert.deepStrictEqual(read(1), {
      entries: [],
      question: ["widget:typed", "waiting", null],
      leading: "widget:typed",
      workListQuestions: ["widget:typed"],
    });
  });

  test("false and 0 are typed answers", () => {
    const registry = valueAskRegistry("value", ["boolean", "integer"]);
    const doc = leafPage("Value", '<lf-value-ask id="typed" active></lf-value-ask>');
    for (const value of [false, 0] as const) {
      const [item] = pageQuestions(
        foldReading(
          doc,
          [
            {
              kind: "action",
              widget: "typed",
              verb: "set",
              detail: { value },
              answered: true,
            },
          ],
          { registry },
        ),
      ).all;
      assert.isTrue(answered(item!));
      assert.strictEqual(item!.answer?.value, value);
    }
  });

  test("changed value does not reuse an earlier completion event", () => {
    const [item] = pageQuestions(
      foldReading(optionsPage("multiple"), [
        choose(["a"], false),
        {
          kind: "action",
          widget: "choice",
          verb: "answer",
          detail: {},
          answered: true,
        },
        choose(["b"]),
      ]),
    ).all;
    assert.deepStrictEqual(item!.answer?.value, ["b"]);
    assert.strictEqual(item!.answer?.event?.id, "e3");
  });

  test("a question in a reply waits on the user until their next message", () => {
    const [waiting] = threadQuestions(
      foldReading(optionsPage("settled"), answeredInWords()),
    ).all;
    assert.deepStrictEqual(
      [waiting!.id, waiting!.state, waiting!.next_actor],
      ["message:asking", "waiting", "user"],
    );
    assert.strictEqual(waiting!.prompt.text, "Weekly or daily?");

    const after = foldReading(
      optionsPage("settled"),
      answeredInWords({ kind: "reply", id: "r", parent: "t", text: "Daily" }),
    );
    const [done] = threadQuestions(after).all;
    assert.isTrue(answered(done!));
    assert.isNull(done!.next_actor);
    assert.deepStrictEqual(done!.answer?.value, { text: "Daily" });
    assert.strictEqual(done!.answer?.event?.id, "r");
    assert.deepStrictEqual(lists(after), [[], ["r"], []]);
  });

  test("a reopened question keeps its id and words and stands on the reply", () => {
    const open = foldReading(optionsPage("settled"), reopenedInWords());
    const [item] = threadQuestions(open).all;
    assert.deepStrictEqual(
      [item!.id, item!.state, item!.next_actor],
      ["message:asking", "waiting", "user"],
    );
    assert.strictEqual(item!.message, "again");
    assert.strictEqual(item!.prompt.text, "Weekly or daily?");
    assert.isNull(item!.answer);
    assert.deepStrictEqual(lists(open)[0], ["message:asking"]);

    const [done] = threadQuestions(
      foldReading(
        optionsPage("settled"),
        reopenedInWords({
          kind: "reply",
          id: "settled",
          parent: "again",
          text: "Weekly",
        }),
      ),
    ).all;
    assert.strictEqual(done!.id, "message:asking");
    assert.isTrue(answered(done!));
    assert.deepStrictEqual(done!.answer?.value, { text: "Weekly" });
  });

  test("resolve/reopen semantics for message questions and served answered flag", () => {
    const settledDoc = optionsPage("settled");
    const resolved: Command = {
      kind: "resolve",
      id: "first",
      author: "agent",
      thread: "t",
    };
    const later: Command = { kind: "reply", id: "later", parent: "t" };
    const again: Command = {
      kind: "reply",
      id: "again",
      author: "agent",
      parent: "t",
      text: "Weekly or daily, after all?",
      question: ["message:asking"],
    };
    for (const [events, actor] of [
      [[resolved], null],
      [[resolved, { ...later, text: "Fix the heading's typo too." }], null],
      [[resolved, again], "user"],
      [[resolved, again, { ...resolved, id: "second" }], null],
    ] as const) {
      const [item] = threadQuestions(
        foldReading(settledDoc, answeredInWords(...events)),
      ).all;
      assert.deepStrictEqual([item!.state, item!.next_actor], ["waiting", actor]);
    }

    const close: Command = { kind: "resolve", id: "close", thread: "t" };
    const reopen: Command = { kind: "reopen", id: "reopen", thread: "t" };
    const size: Command = {
      kind: "reply",
      id: "size",
      author: "agent",
      parent: "t",
      text: "Which size?",
      question: true,
    };
    const standing = (...events: ReadonlyArray<Command>) =>
      Object.fromEntries(
        threadQuestions(foldReading(settledDoc, answeredInWords(...events))).all.map(
          (q) => [q.id, [q.state, q.next_actor] as const],
        ),
      );

    const waiting = ["waiting", "user"] as const;
    const closed = ["waiting", null] as const;
    assert.deepStrictEqual(standing(close, reopen), { "message:asking": waiting });
    for (const seq of [
      [close, size, { ...close, id: "again" }, reopen],
      [close, size, reopen],
    ] as const) {
      assert.deepStrictEqual(standing(...seq), {
        "message:asking": closed,
        "message:size": waiting,
      });
    }
    assert.deepStrictEqual(standing(close, { ...reopen, author: "agent" }), {
      "message:asking": closed,
    });

    const servedOne = (...laterEvents: ReadonlyArray<Command>): ServedQuestion =>
      threadQuestions(foldReading(settledDoc, answeredInWords(...laterEvents))).all[0]!;
    assert.isFalse(servedOne().answered);
    assert.isTrue(
      servedOne({ kind: "reply", id: "said", parent: "asking", text: "Weekly" })
        .answered,
    );
    const closedRecord = servedOne({
      kind: "resolve",
      id: "close-it",
      author: "agent",
      thread: "t",
    });
    assert.deepStrictEqual(
      [closedRecord.next_actor, closedRecord.answered],
      [null, false],
    );
  });

  test("a group stays one question and work_lists merges co-located questions onto one row", () => {
    const [grouped] = pageQuestions(foldReading(optionsPage("", "frame"))).all;
    assert.deepStrictEqual(
      [grouped!.id, grouped!.prompt.target],
      ["widget:choice", "frame"],
    );

    const doc = leafPage(
      "Questions",
      `<p id="intro">Context.</p><section id="case"><h2>Which route?</h2>${optionsMarkup()}</section>`,
    );
    const asked = (
      thread: string,
      anchor: string,
      ...replies: ReadonlyArray<string>
    ): ReadonlyArray<Command> => [
      { kind: "comment", id: thread, text: "Show me.", anchor: { element: anchor } },
      ...replies.map((id) => ({
        kind: "reply",
        id,
        author: "agent",
        parent: thread,
        responds: thread,
        text: "Try it before choosing.",
        question: true,
      })),
    ];
    const events = [
      ...asked("about", "case", "r1", "r2"),
      ...asked("aside", "intro", "r3"),
    ];
    const rows = (browser: ServedBrowser) =>
      viewOf(browser)
        .work_lists.questions.map((row) => [row.id, [...row.also]] as const)
        .sort((a, b) => a[0].localeCompare(b[0]));

    assert.deepStrictEqual(rows(foldReading(doc, events)), [
      ["message:r1", ["message:r2"]],
      ["message:r3", []],
      ["widget:choice", []],
    ]);
    assert.deepStrictEqual(rows(foldReading(doc, [...events, choose(["a"])])), [
      ["message:r1", ["message:r2"]],
      ["message:r3", []],
    ]);
  });

  test("a page listing names the rows questions holds and unread threads", () => {
    const asked: ReadonlyArray<Command> = [
      { kind: "comment", id: "t", text: "Why poll?" },
      {
        kind: "reply",
        id: "r1",
        author: "agent",
        parent: "t",
        responds: "t",
        text: "Use **5 s** or `30 s`?\n\n- fewer reads\n- fresher",
        question: true,
      },
    ];
    const titled: Command = {
      kind: "thread_title",
      author: "agent",
      thread: "t",
      title: "Poll interval",
      agent: "Claude",
      session: "s1",
    };
    const listingFor = (doc: string, events: ReadonlyArray<Command>) => {
      const view = viewOf(foldReading(doc, events));
      return {
        questions: listingQuestionRows(view),
        unread: unreadThreadHeaders(view.thread.threads),
      };
    };

    for (const [extra, title] of [
      [[], null],
      [[titled], "Poll interval"],
    ] as const) {
      assert.deepStrictEqual(
        listingFor(optionsPage("", "route"), [...asked, ...extra]),
        {
          questions: [
            {
              id: "widget:choice",
              kind: "widget",
              title: "Which route?",
              target: "route",
              thread: null,
            },
            { id: "message:r1", kind: "message", title, target: null, thread: "t" },
          ],
          unread: [{ id: "t", title, last_unread: "r1" }],
        },
      );
    }

    // Read and resolved threads stay out of unread_threads.
    assert.deepStrictEqual(
      listingFor(optionsPage("", "route"), [
        ...asked,
        titled,
        { kind: "read", messages: [{ message: "r1", version: "r1" }] },
        { kind: "comment", id: "t2", text: "Done?" },
        {
          kind: "reply",
          id: "r2",
          author: "agent",
          parent: "t2",
          responds: "t2",
          text: "Yes.",
        },
        { kind: "resolve", thread: "t2" },
      ]).unread,
      [],
    );
    assert.deepStrictEqual(
      listingFor(leafPage("Questions", '<p id="intro">Context.</p>'), []),
      { questions: [], unread: [] },
    );

    const longTitle =
      "Which route should the nightly export take " +
      "past the archive ".repeat(8) +
      "now?";
    const longListing = listingFor(
      optionsPage("", "route").replaceAll("Which route?", longTitle),
      [],
    );
    assert.deepStrictEqual(
      longListing.questions.map((item) => item.title),
      [longTitle],
    );
    assert.deepStrictEqual(longListing.unread, []);
  });

  test("a comment on a question hands it to the agent by anchor specificity until reply or gate end", () => {
    const cases: ReadonlyArray<readonly [string, Command, ReadonlyArray<string>]> = [
      ["option", { element: "a", quote: "A" }, ["widget:choice"]],
      ["name", { element: "head", quote: "Two" }, ["widget:choice", "widget:y-choice"]],
      [
        "display-only",
        { element: "shown-a", quote: "A" },
        ["widget:choice", "widget:y-choice"],
      ],
      ["part", { element: "first" }, ["widget:choice", "widget:y-choice"]],
      ["section", { element: "case" }, []],
      ["section-words", { element: "case", quote: "Two weeks" }, []],
      ["section-row", { element: "case", datum: "row-1" }, []],
      ["elsewhere", { element: "intro", quote: "Context" }, []],
    ];
    const items = ["widget:choice", "widget:y-choice"];
    const resolve: Command = { kind: "resolve", thread: "c1" };
    const reply: Command = {
      kind: "reply",
      author: "agent",
      parent: "c1",
      responds: "c1",
      text: "It means the first route.",
    };
    const ownTask: Command = {
      ...reply,
      id: "p1",
      task: { title: "Follow up on docs" },
    };
    const gating: Command = {
      ...reply,
      id: "p2",
      task: {
        title: "Audit first route",
        state: "on_hold",
        waiting_on: "subagent audit",
        gates: ["widget:choice"],
      },
    };
    const end: Command = {
      kind: "task_status",
      author: "agent",
      item: "p2",
      state: "done",
    };

    for (const [label, anchor, held] of cases) {
      const comment: Command = {
        kind: "comment",
        id: "c1",
        text: "What does this mean?",
        anchor,
      };
      const owed = items.filter((id) => !held.includes(id)).sort();
      assert.deepStrictEqual(
        lists(foldReading(FRAMED, [comment])),
        [owed, ["c1"], [...held]],
        label,
      );
      assert.deepStrictEqual(
        lists(foldReading(FRAMED, [comment, resolve])),
        [owed, ["c1"], [...held]],
        `${label} resolved`,
      );
      assert.deepStrictEqual(
        lists(foldReading(FRAMED, [comment, reply])),
        [items, [], []],
        `${label} replied`,
      );
      assert.deepStrictEqual(
        lists(foldReading(FRAMED, [comment, ownTask, resolve])),
        [items, ["p1"], []],
        `${label} own-task`,
      );
      const gated = foldReading(FRAMED, [comment, gating]);
      assert.deepStrictEqual(
        lists(gated),
        [["widget:y-choice"], ["p2"], ["widget:choice"]],
        `${label} gated`,
      );
      const gatedTask = viewOf(gated).tasks.find((t) => t.id === "p2");
      assert.deepStrictEqual(
        gatedTask !== undefined && "gates" in gatedTask ? gatedTask.gates : undefined,
        ["widget:choice"],
      );
      assert.deepStrictEqual(
        lists(foldReading(FRAMED, [comment, gating, end])),
        [items, [], []],
        `${label} gate-ended`,
      );
    }
  });

  test("standalone task gates release on any task end and preserve early answer and undo", () => {
    const ownTask: Command = {
      kind: "task",
      id: "t1",
      author: "agent",
      subject: { kind: "page" },
      title: "Audit first route",
      state: "on_hold",
      waiting_on: "subagent",
      gates: ["widget:choice"],
    };
    assert.deepStrictEqual(lists(foldReading(FRAMED, [ownTask])), [
      ["widget:y-choice"],
      ["t1"],
      ["widget:choice"],
    ]);

    const pick = choose(["a"], true, { id: "a1" });
    const early = viewOf(foldReading(FRAMED, [ownTask, pick]));
    const choiceQ = early.questions.find((q) => q.id === "widget:choice")!;
    assert.strictEqual(choiceQ.state, "ended");
    assert.isNull(choiceQ.next_actor);
    assert.notStrictEqual(early.tasks.find((t) => t.id === "t1")!.state, "ended");

    const undo: Command = { kind: "undo", id: "u1", undoes: "a1", answered: false };
    assert.deepStrictEqual(lists(foldReading(FRAMED, [ownTask, pick, undo])), [
      ["widget:y-choice"],
      ["t1"],
      ["widget:choice"],
    ]);

    for (const outcome of ["done", "failed", "dropped"] as const) {
      assert.deepStrictEqual(
        lists(
          foldReading(FRAMED, [
            ownTask,
            { kind: "task_status", author: "agent", item: "t1", state: outcome },
          ]),
        ),
        [["widget:choice", "widget:y-choice"], [], []],
      );
    }
  });

  test("a task holds a question asked in words until it ends", () => {
    const asked: Command = {
      kind: "comment",
      id: "q",
      author: "agent",
      text: "Which hours count as away?",
      question: true,
    };
    const ownTask: Command = {
      kind: "task",
      id: "t1",
      author: "agent",
      subject: { kind: "page" },
      title: "Read the hours off the sessions",
      gates: ["message:q"],
    };
    const end: Command = {
      kind: "task_status",
      author: "agent",
      item: "t1",
      state: "done",
    };
    const [held, tasks] = lists(foldReading(FRAMED, [asked, ownTask]));
    assert.notInclude(held!, "message:q");
    assert.deepStrictEqual(tasks, ["t1"]);
    assert.include(lists(foldReading(FRAMED, [asked, ownTask, end]))[0]!, "message:q");
  });

  test("a reply after a thread question is the agent's turn until the agent replies or a gate ends", () => {
    const opened: Command = { kind: "comment", id: "t", text: "Help me pick." };
    const asked: Command = {
      kind: "reply",
      id: "question",
      author: "agent",
      parent: "t",
      text: `Which route?\n\n${optionsMarkup("", "t-")}`,
    };
    const later: Command = { kind: "reply", id: "r", parent: "t", text: "C?" };
    const agentReply: Command = {
      kind: "reply",
      author: "agent",
      parent: "t",
      responds: "r",
      text: "No C, sorry.",
    };
    const gating: Command = {
      ...agentReply,
      id: "p2",
      task: { title: "Investigate C", gates: ["widget:t-choice"] },
    };
    const doc = optionsPage("settled");

    assert.deepStrictEqual(lists(foldReading(doc, [opened, asked])), [
      ["widget:t-choice"],
      ["t"],
      [],
    ]);
    assert.deepStrictEqual(lists(foldReading(doc, [opened, asked, later])), [
      [],
      ["r"],
      ["widget:t-choice"],
    ]);
    assert.deepStrictEqual(
      lists(foldReading(doc, [opened, asked, later, agentReply])),
      [["widget:t-choice"], [], []],
    );
    assert.deepStrictEqual(
      lists(
        foldReading(doc, [
          opened,
          asked,
          later,
          { ...agentReply, id: "p", task: { title: "Follow up on C" } },
        ]),
      ),
      [["widget:t-choice"], ["p"], []],
    );
    assert.deepStrictEqual(lists(foldReading(doc, [opened, asked, later, gating])), [
      [],
      ["p2"],
      ["widget:t-choice"],
    ]);
    assert.deepStrictEqual(
      lists(
        foldReading(doc, [
          opened,
          asked,
          later,
          gating,
          { kind: "task_status", author: "agent", item: "p2", state: "done" },
        ]),
      ),
      [["widget:t-choice"], [], []],
    );
  });

  test("settled request repicks keep the new user gesture as provenance without reclosing thread", () => {
    const [item] = pageQuestions(
      foldReading({ 1: optionsPage(), 2: optionsPage("settled") }, [
        choose(["a"]),
        choose(["b"], true, { revision: 2 }),
      ]),
      2,
    ).all;
    assert.isTrue(answered(item!));
    assert.deepStrictEqual(item!.answer?.value, ["b"]);
    assert.strictEqual(item!.answer?.event?.id, "e2");

    // Repicking a withdrawn `resolves` request records provenance without reclosing a reopened thread.
    const reg = structuredClone(defaultLayer) as Record<string, unknown>;
    (
      reg["lf-options"] as { attributes: { properties: Record<string, unknown> } }
    ).attributes.properties["resolves"] = { type: "string" };
    const registry = reg as ComposedRegistry;
    const docs = {
      1: optionsPage('resolves="thread"'),
      2: optionsPage('settled resolves="thread"'),
    };
    const events: Array<Command> = [
      { kind: "comment", id: "thread", text: "Which choice resolves this?" },
      choose(["a"]),
    ];
    assert.isNotNull(
      threadsById(foldReading(docs, events, { registry })).get("thread")?.resolved,
    );

    events.push(
      { kind: "reopen", thread: "thread" },
      choose(["b"], true, { revision: 2 }),
    );
    const reopened = foldReading(docs, events, { registry });
    assert.isNull(threadsById(reopened).get("thread")?.resolved);
    const answer = pageQuestions(reopened, 2).all[0]?.answer;
    assert.deepStrictEqual(answer?.value, ["b"]);
    assert.strictEqual(answer?.event?.id, "e4");
  });

  test("the widget's word on each gesture answers or reopens, and restating any decided step asks again", () => {
    const registry = signoffRegistry();
    const two = signoffPage(["notes", "rollback"]);
    const isAnswered = (
      docs: string | Readonly<Record<number, string>>,
      events: ReadonlyArray<Command>,
      rev = 1,
    ) => answered(pageQuestions(foldReading(docs, events, { registry }), rev).all[0]!);

    assert.isFalse(isAnswered(two, [decided("notes", false)]));
    const both = [decided("notes", false), decided("rollback", true)];
    assert.isTrue(isAnswered(two, both));
    assert.isFalse(
      isAnswered(two, [...both, { kind: "undo", undoes: "e2", answered: false }]),
    );
    // An undo that leaves an answer standing keeps it answered.
    const third = [...both, decided("notes", true, "returned")];
    assert.isTrue(
      isAnswered(two, [...third, { kind: "undo", undoes: "e3", answered: true }]),
    );

    const restatedDocs = {
      1: two,
      2: signoffPage(["notes", "rollback"], ["rollback"]),
    };
    const stamp: Command = {
      kind: "version",
      author: "agent",
      version: 1,
      revision: 2,
      text: "Rewrote the rollback step.",
      restated: ["rollback"],
    };
    assert.isFalse(isAnswered(restatedDocs, [...both, stamp], 2));

    // Restating a step decided before the last gesture also asks again until re-decided.
    const reverseOrder = [decided("rollback", false), decided("notes", true)];
    assert.isTrue(isAnswered(restatedDocs, reverseOrder, 2));
    assert.isFalse(isAnswered(restatedDocs, [...reverseOrder, stamp], 2));
    assert.isTrue(
      isAnswered(
        restatedDocs,
        [...reverseOrder, stamp, { ...decided("rollback", true), revision: 2 }],
        2,
      ),
    );
  });

  test("a view of an earlier version reads no later restatement and markup alone answers nothing", () => {
    const note = (version: number, revision: number, extra?: Command): Command => ({
      kind: "version",
      author: "agent",
      version,
      revision,
      text: "A version.",
      ...extra,
    });
    const events = [
      choose(["a"], true, { revision: 1 }),
      note(1, 2),
      choose(["b"], true, { revision: 2 }),
      note(2, 3, { restated: ["choice"] }),
    ];
    const docs = { 1: optionsPage(), 2: optionsPage(), 3: optionsPage("restated") };
    for (const [rev, expected] of [
      [1, true],
      [3, false],
    ] as const) {
      assert.strictEqual(
        answered(
          pageQuestions(foldReading(docs, events, { viewRevision: rev }), rev).all[0]!,
        ),
        expected,
      );
    }

    const [item] = pageQuestions(
      foldReading(optionsPage().replace('id="a"', 'id="a" selected')),
    ).all;
    assert.isFalse(answered(item!));
    assert.strictEqual(item!.next_actor, "user");
  });

  test("a widget that submits asks while its own form can be sent, and settled ends it", () => {
    const submitReg: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      "lf-playground": { question: { answer: "choose", submits: true } },
      "lf-sample": { exhibit: true } as RegistryObject,
    };
    const cases: ReadonlyArray<readonly [string, boolean]> = [
      ["<form><button>Send</button></form>", true],
      ["<form id=f></form><input type=submit form=f>", true],
      ['<form method="dialog"><button formmethod="post">Send</button></form>', true],
      [
        "<form><button type=button>Try</button><button type=reset>R</button></form>",
        false,
      ],
      ['<form method="dialog"><button>Close</button></form>', false],
      ['<form><button commandfor="d" command="show-modal">More</button></form>', false],
      ["<button>No form</button>", false],
      ["<lf-sample id=s><form><button>Send</button></form></lf-sample>", false],
      [
        "<form></form><lf-playground id=in><form><button>S</button></form></lf-playground>",
        false,
      ],
      [
        "<form id=f></form><lf-playground id=in><button form=f>S</button></lf-playground>",
        false,
      ],
      ["<template><form><button>Send</button></form></template>", false],
    ];
    for (const [markup, shouldAsk] of cases) {
      const doc = parseSourceDocument(
        `<button form=f>Outside</button><lf-playground id=p>${markup}</lf-playground>`,
      );
      assert.strictEqual(
        askingIds(questionSources(doc, submitReg), submitReg).has("p"),
        shouldAsk,
        markup,
      );
    }

    for (const [attrs, shouldAsk] of [
      ["", true],
      [" settled", false],
    ] as const) {
      const doc = parseSourceDocument(
        `<lf-playground id=p${attrs}><form><button>Send</button></form></lf-playground>`,
      );
      assert.strictEqual(
        askingIds(questionSources(doc, playgroundLayer), playgroundLayer).has("p"),
        shouldAsk,
        `attrs=${attrs}`,
      );
    }
  });
});
