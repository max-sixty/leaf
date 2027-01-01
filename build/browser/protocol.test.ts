/** `protocolRefusal` says how far a change to what a page saves moves the page protocol,
 * and refuses a lower move (`protocol.ts`). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SavedSchemas } from "./contract-types.ts";
import { protocolRefusal } from "./protocol.ts";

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
    ownership: { derived: ["meaning"], browser_discard: ["id"] },
    kinds: {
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
  },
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
});
type Saved = ReturnType<typeof saved>;

/** What the build says of `edit` with `protocol` moved to `to`. */
const refusal = (edit: (next: Saved) => void, to = "1.4", from = "1.4") => {
  const next = saved();
  edit(next);
  const at = (schemas: Saved, protocol: string): SavedSchemas =>
    JSON.parse(JSON.stringify({ ...schemas, protocol }));
  return protocolRefusal(at(saved(), from), at(next, to));
};
const poll = (next: Saved) => next.widgets["lf-poll"]!;
const note = (next: Saved) => next.events.kinds["note"]!;

const minor: Record<string, (next: Saved) => void> = {
  "an optional field": (s) => (note(s).properties["mood"] = { type: "string" }),
  "an optional field that needs another": (s) => {
    note(s).properties["mood"] = { type: "string" };
    note(s).dependentRequired = { slug: ["tone"], mood: ["tone"] };
  },
  "an event kind": (s) => (s.events.kinds["flag"] = note(s)),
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
    s.events.kinds["flag"] = note(s);
    delete s.events.kinds["note"];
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

test("before 1.0, either needs the next minor version", () => {
  for (const edit of [...Object.values(minor), ...Object.values(major)]) {
    assert.match(refusal(edit, "0.99", "0.99") ?? "", /from 0\.99 to 0\.100/);
    assert.equal(refusal(edit, "0.100", "0.99"), null);
  }
  assert.equal(
    refusal(() => {}, "1.0", "0.99"),
    null,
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
      "events kinds note.id minLength is new (major)",
      "widgets lf-poll verbs answer is gone (major)",
      "widgets lf-poll verbs mark is new (minor)",
    ],
  );
});
