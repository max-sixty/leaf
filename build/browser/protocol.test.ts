/** `protocolRefusal` says how far a change to what a page saves moves the page protocol,
 * and refuses a lower move (`protocol.ts`). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { protocolSchemas, type SavedSchemas } from "./contract-types.ts";
import { heldSchemas, protocolRefusal } from "./protocol.ts";
import { promisedInterface } from "./promised-interface.ts";
import type { JsonSchemaObject } from "../../server/source/registry-types.ts";

interface Closed {
  type: "object";
  properties: Record<string, unknown>;
  required: string[];
  dependentRequired?: Record<string, string[]>;
  additionalProperties: false;
}
const closed = (
  properties: Record<string, unknown>,
  required: string[] = [],
  rest: Pick<Closed, "dependentRequired"> = {},
): Closed => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
  ...rest,
});

const saved = () => ({
  protocol: "1.4",
  events: {
    note: closed(
      {
        kind: { const: "note" },
        id: { type: "string" },
        tone: { enum: ["plain", "loud"] },
        slug: { type: "string", pattern: "^[a-z]+$", maxLength: 40 },
      },
      ["kind", "id"],
      { dependentRequired: { slug: ["tone"] } },
    ),
  } as Record<string, Closed>,
  layer: closed({ packages: { type: "array" } }, ["packages"]),
  drafts: closed({ store: { type: "string" } }, ["store"]),
  draft: closed({ format: { const: "leaf-draft" } }),
  widgets: {
    "lf-poll": {
      attributes: closed({
        open: { type: "boolean", description: "Whether it takes answers." },
      }),
      verbs: {
        answer: {
          origin: "lf-poll",
          unit: "widget",
          record: { kind: "attribute", attr: "picked" },
          detail: closed({ value: { type: "string" } }, ["value"]),
        },
      } as Record<string, { record: { attr: string }; detail: Closed }>,
      parts: ["bar:"],
    },
  } as Record<
    string,
    {
      attributes: Closed;
      verbs: Record<string, any>;
      parts: string[];
    }
  >,
  contracts: { rows: { schema: closed({}), records: { items: "rows", key: "path" } } },
  interface: {} as Record<string, JsonSchemaObject>,
});
type Saved = ReturnType<typeof saved>;

/** What the build says of `edit` with `protocol` moved to `to`. */
const refusal = (edit: (next: Saved) => void, to = "1.4", from = "1.4") => {
  const next = saved();
  edit(next);
  const at = (schemas: Saved, protocol: string): SavedSchemas =>
    JSON.parse(JSON.stringify({ ...schemas, protocol }));
  return protocolRefusal(heldSchemas(at(saved(), from)), heldSchemas(at(next, to)));
};
const poll = (next: Saved) => next.widgets["lf-poll"]!;
const note = (next: Saved) => next.events["note"]!;

const minor: Record<string, (next: Saved) => void> = {
  "an optional field": (s) => (note(s).properties["mood"] = { type: "string" }),
  "an optional field that needs another": (s) => {
    note(s).properties["mood"] = { type: "string" };
    note(s).dependentRequired = { slug: ["tone"], mood: ["tone"] };
  },
  "an event kind": (s) => (s.events["flag"] = note(s)),
  "an enum value": (s) =>
    (note(s).properties["tone"] = { enum: ["plain", "loud", "low"] }),
  "a looser limit": (s) =>
    (note(s).properties["slug"] = {
      type: "string",
      pattern: "^[a-z]+$",
      maxLength: 60,
    }),
  "a widget": (s) => (s.widgets["lf-new-poll"] = poll(s)),
  "a verb": (s) => (poll(s).verbs["skip"] = poll(s).verbs["answer"]),
  "an optional attribute": (s) => (poll(s).attributes.properties["wide"] = {}),
  "a part's prefix": (s) => poll(s).parts.push("axis:"),
  "an optional field of the drafts": (s) => (s.drafts.properties["pinned"] = {}),
};

const major: Record<string, (next: Saved) => void> = {
  "a field gone": (s) => delete note(s).properties["tone"],
  "a field required": (s) => note(s).required.push("tone"),
  "a saved field that now needs another": (s) =>
    (note(s).dependentRequired = { slug: ["tone"], tone: ["slug"] }),
  "a narrower type": (s) =>
    (note(s).properties["id"] = { type: "string", minLength: 1 }),
  "a tighter limit": (s) =>
    (note(s).properties["slug"] = {
      type: "string",
      pattern: "^[a-z]+$",
      maxLength: 20,
    }),
  "an enum value gone": (s) => (note(s).properties["tone"] = { enum: ["plain"] }),
  "a kind renamed": (s) => {
    s.events["flag"] = note(s);
    delete s.events["note"];
  },
  "a verb renamed": (s) => {
    poll(s).verbs["mark"] = poll(s).verbs["answer"];
    delete poll(s).verbs["answer"];
  },
  "what a verb records": (s) => (poll(s).verbs["answer"].record.attr = "selected"),
  "an attribute gone": (s) => delete poll(s).attributes.properties["open"],
  "a part's prefix gone": (s) => (poll(s).parts = ["column:"]),
  "the key its items go by": (s) => (s.contracts.rows.records.key = "id"),
};

test("from 1.0, a change that only adds needs the next minor version", () => {
  for (const [what, edit] of Object.entries(minor)) {
    assert.match(refusal(edit) ?? "", /from 1\.4 to 1\.5/, what);
    assert.equal(refusal(edit, "1.5"), null, what);
  }
});

test("from 1.0, any other change needs the next major version", () => {
  for (const [what, edit] of Object.entries(major)) {
    for (const lower of ["1.4", "1.5"])
      assert.match(refusal(edit, lower) ?? "", /from 1\.4 to 2\.0/, what);
    assert.equal(refusal(edit, "2.0"), null, what);
  }
});

test("before 1.0, a change to what every page saves needs the next minor version, and a widget's none", () => {
  for (const [what, edit] of Object.entries({ ...minor, ...major })) {
    const next = saved();
    edit(next);
    const { widgets, contracts } = saved();
    const inWidgets =
      !isDeepStrictEqual(next.widgets, widgets) ||
      !isDeepStrictEqual(next.contracts, contracts);
    if (inWidgets) assert.equal(refusal(edit, "0.99", "0.99"), null, what);
    else
      assert.match(refusal(edit, "0.99", "0.99") ?? "", /from 0\.99 to 0\.100/, what);
    assert.equal(refusal(edit, "0.100", "0.99"), null, what);
  }
});

test("a lowered version is refused", () => {
  for (const [to, from] of [
    ["1.3", "1.4"],
    ["0.99", "0.100"],
    ["1.9", "2.0"],
  ] as const)
    assert.match(refusal(() => {}, to, from) ?? "", /is earlier than/);
});

test("the change to 1.0 passes, and brings in the names Leaf's widgets save", async () => {
  const now = { ...(await protocolSchemas()).saved, interface: {} };
  const before = heldSchemas({ ...now, protocol: "0.103" });
  const released = heldSchemas({ ...now, protocol: "1.0" });
  assert.equal(protocolRefusal(before, released), null);
  assert.equal(before.widgets, undefined);
  assert.ok(released.widgets?.["lf-options"]?.["verbs"]);
  assert.ok(released.contracts?.["file-list"]);
  assert.equal(released.contracts["fleet-order"], undefined);
  const renamed = structuredClone(released) as SavedSchemas & {
    widgets: Record<string, { verbs: Record<string, unknown> }>;
  };
  renamed.widgets["lf-options"]!.verbs["pick"] =
    renamed.widgets["lf-options"]!.verbs["choose"];
  delete renamed.widgets["lf-options"]!.verbs["choose"];
  assert.match(
    protocolRefusal(released, renamed) ?? "",
    /verbs choose is gone \(major\)/,
  );
});

test("an annotation moves nothing, and a field named like one is still a field", () => {
  assert.equal(
    refusal((s) => {
      poll(s).attributes.properties["open"] = {
        type: "boolean",
        description: "Other.",
      };
    }),
    null,
  );
  assert.match(
    refusal((s) => (note(s).properties["description"] = {})) ?? "",
    /note\.description is new \(minor\)/,
  );
});

test("a refusal names each change and how far it moves the protocol", () => {
  assert.deepEqual(
    refusal((s) => {
      major["a verb renamed"]!(s);
      major["a narrower type"]!(s);
    })
      ?.split("\n")
      .slice(1, 4),
    [
      "events note.id minLength is new (major)",
      "widgets lf-poll verbs answer is gone (major)",
      "widgets lf-poll verbs mark is new (minor)",
    ],
  );
});

/** The refusal when the promised `mark` goes from one declaration to another. */
const markRefusal = (before: string, after: string): string | null => {
  const names = { modules: { "/runtime/leaf.js": ["mark"] }, styling: [] };
  const read = (source: string) =>
    promisedInterface(
      names,
      new Map([
        [
          "browser/types/public/runtime/leaf.d.ts",
          Buffer.from('export { drawn as mark } from "./_internal/mark.js";'),
        ],
        ["browser/types/public/runtime/_internal/mark.d.ts", Buffer.from(source)],
      ]),
    );
  const at = (source: string): SavedSchemas =>
    JSON.parse(JSON.stringify({ ...saved(), interface: read(source) }));
  return protocolRefusal(heldSchemas(at(before)), heldSchemas(at(after)));
};

test("a call a page's own widget makes can't stop working within a major version", () => {
  const was =
    "export declare function drawn(key: string, at: { label: string }): void;";
  // A new first argument, as one change gave `itemMarks`.
  assert.match(
    markRefusal(
      was,
      "export declare function drawn(element: Element, key: string, at: { label: string }): void;",
    ) ?? "",
    /leaf\.js mark.* \(major\)/,
  );
  // Renamed option, and one newly required.
  for (const at of ["{ name: string }", "{ label: string; id: string }"])
    assert.match(
      markRefusal(
        was,
        `export declare function drawn(key: string, at: ${at}): void;`,
      ) ?? "",
      /\(major\)/,
    );
  // An option or an argument a call may leave out adds a name.
  const wider = markRefusal(
    was,
    "export declare function drawn(key: string, at: { label: string; id?: string }, on?: Date): void;",
  );
  assert.match(wider ?? "", /\(minor\)/);
  assert.doesNotMatch(wider ?? "", /\(major\)/);
  // What an argument is called and where a type stands reach no call.
  assert.equal(
    markRefusal(
      was,
      "interface At { label: string }\nexport declare function drawn(id: string, at: At): void;",
    ),
    null,
  );
  assert.throws(() => markRefusal(was, "export {};"), /names mark/);
});
