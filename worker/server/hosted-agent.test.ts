/** What leaf.page's own package tells its demo agent, against Leaf's clauses. */
import { expect, test } from "vitest";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import hostedRegistry from "../hosted-agent/registry.json";

interface Clause {
  readonly text: string;
  readonly when?: { readonly required?: ReadonlyArray<string> };
}
type Clauses = Readonly<Record<string, ReadonlyArray<Clause>>>;

/**
 * A package restates an input's clauses as one list, so the site's lists repeat Leaf's
 * and replace only what every answer is told, and what a press that hands work over is.
 * They leave out Leaf's two clauses on asking about a press and changing the form it came
 * from, since the site's agent answers every press in one way.
 */
test("the site changes only how a visitor is answered", async () => {
  const leaf = {
    handling: kernelRegistry.$events.handling as Clauses,
    answering: kernelRegistry.$events.answering as Clauses,
  };
  expect(Object.keys(hostedRegistry)).toEqual(["$events"]);
  const { handling, answering, ...others } = hostedRegistry.$events;
  expect(others).toEqual({});
  expect(Object.keys(handling)).toEqual(["action"]);

  const replaced: Array<string> = [];
  for (const [shape, clauses] of Object.entries(answering as Clauses)) {
    // The site answers a button as it does a choice.
    const kept = leaf.answering[shape]!.filter(
      ({ when }) => when !== undefined && !JSON.stringify(when).includes("command"),
    );
    expect(clauses.slice(-kept.length)).toEqual(kept);
    replaced.push(...clauses.slice(0, -kept.length).map(({ text }) => text));
  }
  const asks = "If you need clarification, ask in a thread on the affected element.";
  const pressed = leaf.handling["action"]!;
  const told = pressed.filter(({ text }) => !text.startsWith(asks));
  expect(told).toHaveLength(pressed.length - 2);
  const action: ReadonlyArray<Clause> = handling.action;
  expect(action.map(({ when }) => when)).toEqual(told.map(({ when }) => when));
  expect(action.map(({ text }) => text)).toEqual(told.map(({ text }) => text));
  expect(replaced).toHaveLength(3);

  const instructions = await Bun.file(
    new URL("../hosted-agent.md", import.meta.url),
  ).text();
  for (const text of replaced) {
    const [, section] = /your instructions say under “(.+?)”/.exec(text)!;
    expect(instructions).toContain(`\n## ${section}\n`);
  }
});
