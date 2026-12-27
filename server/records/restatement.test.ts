/**
 * What the user's decisions on a question come to across a version, by the three rules
 * `events.md`, "Widget answers", states:
 *
 * - each of the user's gestures carries the widget's word on whether its question is
 *   answered, and the latest gesture in force decides;
 * - a version marking an element `restated` takes that element out of each of the
 *   user's decisions resting on it, a set losing it as a member and any other decision
 *   going, and brings back no decision the user had replaced;
 * - that version asks the question again, until the user's next gesture on it.
 *
 * A pick leaves out an option a version removed, which asks nothing again.
 *
 * Every reader of what stands agrees: the served projection the browser folds, the
 * question and the undo list.
 */
import { beforeAll, describe, expect, test } from "vitest";
import type {
  ServedBrowser,
  ServedProjection,
  ServedQuestion,
} from "../../browser/types/contract";
import type { ComposedRegistry } from "../source/registry";
import { foldReading, leafPage, modelLayer, projected } from "./fold-test-helpers";
import { answered, collection } from "./standing";

const CHOOSE = ["choice", "choice", "choose"] as const;
const DONE = ["choice", "choice", "answer"] as const;

let defaultRegistry: ComposedRegistry;
let playgroundRegistry: ComposedRegistry;

beforeAll(async () => {
  [defaultRegistry, playgroundRegistry] = await Promise.all([
    modelLayer(),
    modelLayer("playground"),
  ]);
});

const reading = (
  documents: string | Readonly<Record<number, string>>,
  events: ReadonlyArray<Readonly<Record<string, unknown>>>,
  viewRevision?: number,
): ServedBrowser => foldReading(documents, events, defaultRegistry, viewRevision);

const playgroundReading = (
  documents: string | Readonly<Record<number, string>>,
  events: ReadonlyArray<Readonly<Record<string, unknown>>>,
): ServedBrowser => foldReading(documents, events, playgroundRegistry);

const group = (
  options = "abc",
  opts: {
    readonly multiple?: boolean;
    readonly restated?: ReadonlyArray<string>;
  } = {},
): string => {
  const restated = new Set(opts.restated ?? []);
  const marked = (id: string) => (restated.has(id) ? " restated" : "");
  const inner = [...options]
    .map(
      (option) =>
        `<lf-option id="${option}"${marked(option)}>${option.toUpperCase()}</lf-option>`,
    )
    .join("");
  const kind = opts.multiple ? " multiple" : "";
  return leafPage(
    "Questions",
    `<lf-options id="choice"${kind}${marked("choice")}>${inner}</lf-options>`,
  );
};

const picked = (
  options: ReadonlyArray<string>,
  opts: {
    readonly answered: boolean;
    readonly revision?: number;
    readonly id?: string;
  },
): Record<string, unknown> => ({
  kind: "action",
  widget: "choice",
  verb: "choose",
  detail: { value: [...options] },
  answered: opts.answered,
  ...(opts.revision !== undefined ? { revision: opts.revision } : {}),
  ...(opts.id !== undefined ? { id: opts.id } : {}),
});

const OWN_WORDS = { value: ["a", "b"], words: ["Slate"] };

const DONE_PRESS: Readonly<Record<string, unknown>> = {
  kind: "action",
  widget: "choice",
  verb: "answer",
  detail: {},
  answered: true,
};

const rewrote = (
  ids: ReadonlyArray<string>,
  overrides?: Readonly<Record<string, unknown>>,
): Record<string, unknown> => ({
  kind: "version",
  author: "agent",
  version: 1,
  revision: 2,
  text: "Rewrote the question.",
  restated: [...ids],
  ...overrides,
});

const sameCoord = (
  a: ReadonlyArray<string>,
  b: readonly [string, string, string],
): boolean => a.length === 3 && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

const coordinateOf = ({ event }: ServedProjection["entries"][number]) => [
  event.widget,
  event.meaning.units[0]!,
  event.verb,
];

const standing = (
  state: ServedBrowser,
  coordinate: readonly [string, string, string],
  revision = 2,
): unknown => {
  const projection = projected(state, revision);
  const winners = new Set(projection.desired);
  const values = projection.entries
    .filter(
      (entry) =>
        winners.has(entry.event.id) && sameCoord(coordinateOf(entry), coordinate),
    )
    .map((entry) => entry.value);
  return values.length > 0 ? values[0] : null;
};

const done = (state: ServedBrowser, revision = 2): boolean => {
  const projection = projected(state, revision);
  const winners = new Set(projection.desired);
  return projection.entries.some(
    (entry) => sameCoord(coordinateOf(entry), DONE) && winners.has(entry.event.id),
  );
};

const question = (state: ServedBrowser, revision = 2): ServedQuestion => {
  const items = collection(
    state.views[String(revision)]!.questions.filter(
      (item) => item.source.kind === "widget",
    ),
  ).all;
  expect(items).toHaveLength(1);
  return items[0]!;
};

const asks = (state: ServedBrowser, revision = 2): boolean => {
  const item = question(state, revision);
  return item.state === "waiting" && item.next_actor === "user";
};

const SENT = { worktop: "quartz", tap: "brass" } as const;

const formAction = (
  verb: "tune" | "choose",
  values: Readonly<Record<string, string>>,
  revision = 1,
  overrides?: Readonly<Record<string, unknown>>,
): Record<string, unknown> => ({
  kind: "action",
  widget: "choice",
  verb,
  revision,
  detail: {
    values: { ...values },
    ...(verb === "choose"
      ? { changed: Object.keys(values), says: { summary: "Build it." } }
      : {}),
  },
  answered: true,
  ...overrides,
});

describe("records/restatement (pure-fold widget answers across versions)", () => {
  test("a rewritten option clears a single choice and its prior pick, leaving undo empty", () => {
    const documents = { 1: group(), 2: group("abc", { restated: ["b"] }) };
    const events = [
      picked(["a"], { answered: true }),
      picked(["b"], { answered: true }),
      rewrote(["b"]),
    ];
    const state = reading(documents, events);
    expect(standing(state, CHOOSE)).toBeNull();
    expect(asks(state)).toBe(true);
    expect(state.views["2"]!.undo).toEqual([]);

    const undone = reading(documents, [
      ...events,
      { kind: "undo", undoes: "e2", answered: true },
    ]);
    expect(standing(undone, CHOOSE)).toBeNull();
    expect(asks(undone)).toBe(true);
  });

  test("a rewritten option the user moved away from asks again with the current pick kept", () => {
    const documents = { 1: group(), 2: group("abc", { restated: ["a"] }) };
    const state = reading(documents, [
      picked(["a"], { answered: true }),
      picked(["b"], { answered: true }),
      rewrote(["a"]),
    ]);
    expect(standing(state, CHOOSE)).toEqual(["b"]);
    expect(asks(state)).toBe(true);
  });

  test.each([
    ["b", ["a"]],
    ["c", ["a", "b"]],
  ] as const)(
    "a rewritten option (%s) leaves the rest of a multiple pick (%j), withdraws Done, and asks again",
    (rewritten, kept) => {
      const documents = {
        1: group("abc", { multiple: true }),
        2: group("abc", { multiple: true, restated: [rewritten] }),
      };
      const state = reading(documents, [
        picked(["a"], { answered: false }),
        picked(["a", "b"], { answered: false }),
        DONE_PRESS,
        rewrote([rewritten]),
      ]);
      expect(standing(state, CHOOSE)).toEqual([...kept]);
      expect(done(state)).toBe(false);
      expect(asks(state)).toBe(true);
    },
  );

  test.each([true, false])(
    "a rewritten part takes back an approval of the whole while keeping a part flag (answers=%s)",
    (answers) => {
      const registry: ComposedRegistry = {
        ...structuredClone(defaultRegistry),
        "lf-approval": {
          attributes: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
          },
          content: "markup",
          verbs: {
            approve: {
              unit: "widget",
              detail: {
                type: "object",
                properties: { note: { type: "string" } },
                additionalProperties: false,
              },
            },
            flag: {
              unit: "part",
              detail: {
                type: "object",
                properties: { part: { type: "string" } },
                required: ["part"],
                additionalProperties: false,
              },
            },
          },
          awaits: { value: "approve" },
        },
      };
      const plan = (budget: string) =>
        leafPage(
          "Plan",
          `<lf-approval id="plan">${budget}<p id="dates">May to July.</p></lf-approval>`,
        );
      const documents = {
        1: plan('<p id="budget">£4,000.</p>'),
        2: plan('<p id="budget" restated>£6,000.</p>'),
      };
      const approval = {
        kind: "action",
        widget: "plan",
        verb: "approve",
        detail: { note: "Go ahead." },
        answered: answers,
      };
      const flag = {
        ...approval,
        verb: "flag",
        detail: { part: "dates" },
        answered: false,
      };

      const approved = (...events: ReadonlyArray<Record<string, unknown>>): boolean => {
        const state = foldReading(documents, [flag, approval, ...events], registry);
        const projection = projected(state, 2);
        const winners = new Set(projection.desired);
        const verbs = projection.entries
          .filter((entry) => winners.has(entry.event.id))
          .map((entry) => entry.event.verb);
        expect(verbs).toContain("flag");
        expect(asks(state)).toBe(!(answers && verbs.includes("approve")));
        return verbs.includes("approve");
      };

      expect(approved(rewrote([]))).toBe(true);
      expect(approved(rewrote(["budget"]))).toBe(false);
      expect(approved(rewrote(["budget"]), { ...approval, revision: 2 })).toBe(true);
    },
  );

  test("a rewritten option never brings back an option the user unpicked", () => {
    const documents = {
      1: group("abc", { multiple: true }),
      2: group("abc", { multiple: true, restated: ["b"] }),
    };
    const state = reading(documents, [
      picked(["a"], { answered: false }),
      picked(["a", "b"], { answered: false }),
      picked(["b"], { answered: false }),
      rewrote(["b"]),
    ]);
    expect(standing(state, CHOOSE)).toBeNull();
    expect(asks(state)).toBe(true);
    expect(state.views["2"]!.undo).toEqual([]);
  });

  test("a pick changed after Done leaves the question answered", () => {
    const state = reading({ 1: group("abc", { multiple: true }) }, [
      picked(["a"], { answered: false }),
      DONE_PRESS,
      picked(["a", "b"], { answered: true }),
    ]);
    expect(answered(question(state, 1))).toBe(true);
  });

  test("a step added without restated leaves a checklist answered", () => {
    const documents = {
      1: group("ab", { multiple: true }),
      2: group("abc", { multiple: true }),
    };
    const state = reading(documents, [
      picked(["a"], { answered: false }),
      DONE_PRESS,
      rewrote([]),
    ]);
    expect(answered(question(state))).toBe(true);
  });

  test("restating a group asks again with every pick kept while withdrawing Done", () => {
    const documents = {
      1: group("ab", { multiple: true }),
      2: group("abc", { multiple: true, restated: ["choice"] }),
    };
    const state = reading(documents, [
      picked(["a", "b"], { answered: false }),
      DONE_PRESS,
      rewrote(["choice"]),
    ]);
    expect(standing(state, CHOOSE)).toEqual(["a", "b"]);
    expect(done(state)).toBe(false);
    expect(asks(state)).toBe(true);

    const reanswered = reading(documents, [
      picked(["a", "b"], { answered: false }),
      DONE_PRESS,
      rewrote(["choice"]),
      { ...DONE_PRESS, revision: 2 },
    ]);
    expect(answered(question(reanswered))).toBe(true);
  });

  test("the last of two crossing gestures says whether the question is answered", () => {
    const state = reading({ 1: group("abc", { multiple: true }) }, [
      picked(["a"], { answered: false }),
      DONE_PRESS,
      picked(["a"], { answered: false }),
    ]);
    expect(asks(state, 1)).toBe(true);
    expect(done(state, 1)).toBe(true);
  });

  test("a pick from a tab on the older version asks again", () => {
    const documents = { 1: group(), 2: group("abc", { restated: ["choice"] }) };
    const state = reading(documents, [
      rewrote(["choice"]),
      picked(["c"], { answered: true, revision: 2 }),
      picked(["a"], { answered: true }),
    ]);
    expect(standing(state, CHOOSE)).toEqual(["a"]);
    expect(asks(state)).toBe(true);
  });

  test("a late pick holding a rewritten option keeps the rest", () => {
    const documents = {
      1: group("abc", { multiple: true }),
      2: group("abc", { multiple: true, restated: ["b"] }),
    };
    const state = reading(documents, [
      rewrote(["b"]),
      picked(["a", "b"], { answered: false }),
    ]);
    expect(standing(state, CHOOSE)).toEqual(["a"]);
    expect(asks(state)).toBe(true);
  });

  test("a removed option leaves a multiple pick, and returns to it with the option", () => {
    const documents = {
      1: group("abc", { multiple: true }),
      2: group("ac", { multiple: true }),
    };
    const events = [
      picked(["a"], { answered: false }),
      { ...picked(["a", "b"], { answered: false }), detail: OWN_WORDS },
      DONE_PRESS,
    ];
    const state = reading(documents, events);
    expect(standing(state, CHOOSE)).toEqual(["a"]);
    const { entries } = projected(state, 2);
    expect(entries.find(({ event }) => event.id === "e2")?.event.detail).toEqual({
      value: ["a"],
      words: ["Slate"],
    });
    expect(question(state).answer?.value).toEqual(["a"]);
    expect(done(state)).toBe(true);
    expect(answered(question(state))).toBe(true);

    const back = { ...documents, 3: documents[1] };
    expect(standing(reading(back, events), CHOOSE, 3)).toEqual(["a", "b"]);
    const since = picked(["a", "c"], { answered: false, revision: 2 });
    expect(standing(reading(back, [...events, since]), CHOOSE, 3)).toEqual(["a", "c"]);
  });

  test("removing the one option picked brings back no earlier pick until it is undone", () => {
    const documents = { 1: group(), 2: group("ac") };
    const events = [
      picked(["a"], { answered: true }),
      picked(["b"], { answered: true }),
    ];
    const state = reading(documents, events);
    expect(standing(state, CHOOSE)).toEqual([]);
    expect(answered(question(state))).toBe(true);

    const undone = reading(documents, [
      ...events,
      { kind: "undo", undoes: "e2", answered: true },
    ]);
    expect(standing(undone, CHOOSE)).toEqual(["a"]);
  });

  test("undoing every pick since a question was asked again leaves it asked", () => {
    const documents = { 1: group(), 2: group("abc", { restated: ["b"] }) };
    const askedAgain = [picked(["a"], { answered: true }), rewrote(["b"])];
    const pickB = picked(["b"], { answered: true, revision: 2 });
    const pickC = picked(["c"], { answered: true, revision: 2 });
    const undo = (eventId: string) => ({
      kind: "undo",
      undoes: eventId,
      answered: true,
    });

    const singleEvents = [...askedAgain, pickB, undo("e3")];
    const state = reading(documents, singleEvents);
    expect(standing(state, CHOOSE)).toEqual(["a"]);
    expect(asks(state)).toBe(true);
    const before = reading(documents, singleEvents, 1);
    expect(answered(question(before, 1))).toBe(true);

    // With two picks made since, first undo restores the other (answered), second leaves none.
    const twoEvents = [...askedAgain, pickC, pickB, undo("e4")];
    const twoState = reading(documents, twoEvents);
    expect(standing(twoState, CHOOSE)).toEqual(["c"]);
    expect(answered(question(twoState))).toBe(true);
    expect(asks(reading(documents, [...twoEvents, undo("e3")]))).toBe(true);

    // A pick of c from a tab on the older version stands, and is no answer either.
    const lateState = reading(documents, [
      ...askedAgain,
      pickB,
      picked(["c"], { answered: true }),
      undo("e3"),
    ]);
    expect(standing(lateState, CHOOSE)).toEqual(["c"]);
    expect(asks(lateState)).toBe(true);

    // Asked a second time, restating b clears the earlier pick too rather than restoring a.
    const twiceState = reading({ ...documents, 3: group("abc", { restated: ["b"] }) }, [
      ...askedAgain,
      pickB,
      rewrote(["b"], { revision: 3, version: 2 }),
      undo("e3"),
    ]);
    expect(standing(twiceState, CHOOSE, 3)).toBeNull();
    expect(asks(twiceState, 3)).toBe(true);
  });

  test.each([false, true])(
    "a rewritten form keeps what changed since it was sent (late=%s)",
    (late) => {
      const page = (worktop: string, restated = "") =>
        leafPage(
          "Kitchen",
          `<lf-playground id="choice"${restated}><form>
<label>Worktop <input name="worktop" value="${worktop}"></label>
<label>Tap <input name="tap" value="brass"></label></form>
<output name="summary">Build it.</output></lf-playground>`,
        );
      const documents: Record<number, string> = {
        1: page("laminate"),
        2: page("oak", " restated"),
      };
      const changed = formAction("tune", { worktop: "quartz", tap: "copper" });
      const arrivals = late
        ? [rewrote(["choice"]), changed]
        : [changed, rewrote(["choice"])];
      const events = [
        formAction("tune", SENT),
        formAction("choose", SENT),
        ...arrivals,
      ];

      const tuned = (
        docs: Readonly<Record<number, string>>,
        evs: ReadonlyArray<Record<string, unknown>>,
      ) => {
        const maxRev = Math.max(...Object.keys(docs).map(Number));
        const projection = projected(playgroundReading(docs, evs), maxRev);
        const winners = new Set(projection.desired);
        return projection.entries
          .filter((entry) => winners.has(entry.event.id) && entry.event.verb === "tune")
          .map((entry) => entry.event.detail["values"]);
      };

      expect(tuned(documents, events)).toEqual([{ tap: "copper" }]);

      const again = rewrote(["choice"], { version: 2, revision: 3 });
      const sent = formAction("choose", { worktop: "oak", tap: "copper" }, 2);
      const docs3 = { ...documents, 3: documents[2]! };
      expect(tuned(docs3, [...events, again])).toEqual([{ tap: "copper" }]);
      expect(tuned(docs3, [...events, sent, again])).toEqual([]);
      const unsent = {
        kind: "undo",
        undoes: `e${events.length + 1}`,
        answered: true,
      };
      expect(tuned(docs3, [...events, sent, unsent, again])).toEqual([
        { tap: "copper" },
      ]);
    },
  );

  test("a rewritten field takes back a send and keeps its tuned values", () => {
    const page = (restated = "") =>
      leafPage(
        "Kitchen",
        `<lf-playground id="choice"><form><p id="tops"${restated}>
<label>Worktop <input name="worktop" value="laminate"></label></p>
<label>Tap <input name="tap" value="brass"></label><button>Send</button></form>
<output name="summary">Build it.</output></lf-playground>`,
      );
    const state = playgroundReading({ 1: page(), 2: page(" restated") }, [
      formAction("tune", SENT, 1, { answered: false }),
      formAction("choose", SENT),
      rewrote(["tops"]),
    ]);
    const projection = projected(state, 2);
    const winners = new Set(projection.desired);
    expect(
      projection.entries
        .filter((entry) => winners.has(entry.event.id))
        .map((entry) => [entry.event.verb, entry.event.detail["values"]]),
    ).toEqual([["tune", SENT]]);
    expect(asks(state)).toBe(true);
  });

  test("a question rewritten inside an accepted proposal leaves the proposal accepted", () => {
    const page = (restated = "") =>
      leafPage(
        "Plan",
        `<lf-suggestion id="add"><ins><lf-options id="when">
<lf-option id="may"${restated}>May</lf-option><lf-option id="june">June</lf-option>
</lf-options></ins></lf-suggestion>`,
      );
    const accepted = {
      kind: "action",
      widget: "add",
      verb: "decide",
      detail: { outcome: "accept" },
      answered: true,
    };
    const state = reading({ 1: page(), 2: page(" restated") }, [
      accepted,
      rewrote(["may"]),
    ]);
    expect(projected(state, 2).desired).toEqual(["e1"]);
  });

  test("undoing a pick made on an older version leaves the question answered", () => {
    const documents = { 1: group(), 2: group() };
    const events = [
      rewrote([]),
      picked(["a"], { answered: true, revision: 2 }),
      picked(["b"], { answered: true }),
      { kind: "undo", undoes: "e3", answered: false },
    ];
    const state = reading(documents, events);
    expect(standing(state, CHOOSE)).toEqual(["a"]);
    expect(answered(question(state))).toBe(true);

    const older = reading(documents, events, 1);
    expect(standing(older, CHOOSE, 1)).toBeNull();
    expect(asks(older, 1)).toBe(true);

    expect(
      asks(
        reading(documents, [
          ...events,
          { kind: "undo", undoes: "e2", answered: false },
        ]),
      ),
    ).toBe(true);
  });

  test.each([false, true])(
    "undoing both picks oldest-first asks again (restated=%s)",
    (restated) => {
      const documents = { 1: group(), 2: group() };
      const revision = restated ? 2 : 1;
      const events: Array<Record<string, unknown>> = [
        ...(restated ? [rewrote(["choice"])] : []),
        picked(["a"], { answered: true, id: "first", revision }),
        picked(["b"], { answered: true, id: "second", revision }),
        { kind: "undo", undoes: "first", answered: true },
      ];
      expect(asks(reading(documents, events))).toBe(false);

      events.push({ kind: "undo", undoes: "second", answered: false });
      expect(asks(reading(documents, events))).toBe(true);
    },
  );
});
