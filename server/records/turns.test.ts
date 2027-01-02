/** What a view reads of the log's turns agrees with the agent's own record. */
import { expect, it } from "@effect/vitest";
import { Result } from "effect";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import { admitEvent, createMemoryPageView } from "./admission";
import type { EventRecord } from "./events";
import { leafPage, loadComposedRegistry } from "./test-helpers";
import { readTurns } from "./turns";
import { attentionReading, pageWork } from "./workflows";

const registry = await loadComposedRegistry([]);
const ask = (id: string, label: string) =>
  `<lf-group id="${id}-group" label="${label}"><lf-options id="${id}">` +
  `<lf-option id="${id}-a" label="East"><strong>East</strong></lf-option>` +
  `<lf-option id="${id}-b" label="West"><strong>West</strong></lf-option></lf-options></lf-group>`;
const document = parseSourceDocument(leafPage("t", ask("plan", "Which plan?")));
const reading = createSourceReading(document, registry);

it("says each event's thread and what settled each ask, as the agent's record does", () => {
  const view = createMemoryPageView({ document, registry });
  const log: Array<EventRecord> = [];
  const turns = () => readTurns(pageWork([...log], reading, 1));
  const now = "2026-10-30T12:00:00Z";
  const add = (kind: string, id: string, rest: object, author = "user") => {
    const event = { kind, id, author, ts: now, ...rest };
    const admitted = admitEvent(view, log, event, { now });
    if (Result.isFailure(admitted)) throw new Error(admitted.failure.message);
    log.push(admitted.success);
    // What no event has settled is what the agent owes, each by its newest event.
    const open = turns().asks.filter(({ settled }) => settled === null);
    expect(open.map(({ events }) => events.at(-1)).sort()).toEqual(
      [...attentionReading(pageWork([...log], reading, 1)).answers].sort(),
    );
  };
  const said = { revision: 1, text: "Words" };
  const pick = (widget: string, value: string) => ({
    ...{ revision: 1, widget, verb: "choose", detail: { value: [value] } },
  });

  add("comment", "c1", said);
  add("reply", "c2", { ...said, parent: "c1" });
  add("reply", "taken", { ...said, parent: "c1" });
  add("undo", "u1", { undoes: "taken" });
  add("edit", "e1", { message: "c1", text: "Other words", base: "c1" });
  add("reply", "a1", { ...said, parent: "c1", responds: "e1" }, "agent");

  const question = `Which region?\n\n${ask("region", "Which region?")}`;
  add("comment", "q1", { revision: 1, text: question }, "agent");
  add("action", "p1", pick("region", "region-b"));
  add("reply", "a2", { ...said, parent: "q1", responds: "p1" }, "agent");

  add("comment", "c3", said);
  add("resolve", "r1", { thread: "c3" });
  expect(turns().asks.at(-1)).toEqual({ events: ["c3"], settled: null, stopped: "r1" });
  add("reopen", "o1", { thread: "c3" });
  add("resolve", "r2", { thread: "c3" }, "agent");

  add("action", "p2", pick("plan", "plan-a"));
  add("task_status", "s1", { item: "p2", state: "done" }, "agent");

  const { events, asks } = turns();
  expect(asks.toSorted((a, b) => (a.events[0]! < b.events[0]! ? -1 : 1))).toEqual([
    { events: ["c1", "c2", "e1"], settled: "a1", stopped: null },
    { events: ["c3"], settled: "r2", stopped: null },
    { events: ["p1"], settled: "a2", stopped: null },
    { events: ["p2"], settled: "s1", stopped: null },
  ]);
  expect(events).toMatchObject({
    c1: { thread: "c1", version: "e1" },
    c2: { thread: "c1" },
    taken: { thread: "c1", withdrawn: true },
    p1: { thread: "q1", action: { form: "choice", chosen: ["West"] } },
    r1: { thread: "c3" },
  });
  expect(events["p2"]).not.toHaveProperty("thread");
});
