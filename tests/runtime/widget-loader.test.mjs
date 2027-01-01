/* What `adoptWidgetModule` refuses when loading a widget module, since nothing else in
   an author's path would say it. */
import assert from "node:assert/strict";
import test from "node:test";

import { Html, Schema } from "/vendor/effect-ui.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { widgetProps } from "/runtime/leaf.js";
import { adoptWidgetModule } from "/runtime/records/widget-loader.js";
import { registry } from "/runtime/state/registry.js";
import { widgetMetaAtom } from "/runtime/state/widget-output.js";

const takes = (...props) =>
  Html.component({
    name: "Recipe",
    props: Schema.Struct({
      ...widgetProps,
      ...Object.fromEntries(
        props.map((name) => [name, Schema.optional(Schema.Unknown)]),
      ),
    }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({ init: () => null, update: {}, view: (h) => h.empty });

test("a widget module must export an Effect UI component as default", () => {
  registry["lf-empty"] = {};
  registry.$modules = { "lf-empty": "page/widgets/lf-empty.js" };
  assert.throws(
    () => adoptWidgetModule("lf-empty", {}),
    /\/page\/widgets\/lf-empty\.js must export an Effect UI component as default/,
  );
  assert.throws(
    () => adoptWidgetModule("lf-empty", { default: {} }),
    /\/page\/widgets\/lf-empty\.js must export an Effect UI component as default/,
  );
  assert.throws(
    () =>
      adoptWidgetModule("lf-empty", {
        default: Html.component({
          name: "Unmade",
          props: Schema.Struct(widgetProps),
          model: Schema.Null,
          message: Schema.Never,
        }),
      }),
    /\/page\/widgets\/lf-empty\.js must export an Effect UI component as default/,
  );
});

test("a widget names only props that Leaf fills", () => {
  registry["lf-recipe"] = {
    attributes: { properties: { serves: { type: "string" } } },
    inputs: { steps: { property: "steps" } },
  };
  assert.throws(
    () => adoptWidgetModule("lf-recipe", { default: takes("steps", "serves") }),
    /<lf-recipe>'s prop "serves"; h\.props\.attrs holds the attributes/,
  );
  adoptWidgetModule("lf-recipe", { default: takes("steps") });
  assert.throws(
    () => adoptWidgetModule("lf-recipe", { default: takes("value") }),
    /prop "value"/,
  );
  registry["lf-recipe"].content = "data";
  adoptWidgetModule("lf-recipe", { default: takes("value") });
});

test("adoptWidgetModule rejects declared inputs whose property collides with widgetProps", () => {
  for (const prop of ["children", "root"]) {
    registry["lf-clash"] = {
      inputs: { items: { source: "source", contract: "rows", property: prop } },
    };
    assert.throws(
      () => adoptWidgetModule("lf-clash", { default: takes() }),
      new RegExp(`<lf-clash>'s input "items".*widgetProps key "${prop}"`),
    );
  }
  // An input without `property` reaches no component, so its input key does not collide.
  registry["lf-clash"] = {
    inputs: { state: { source: "source", contract: "rows" } },
  };
  adoptWidgetModule("lf-clash", { default: takes() });
});

test("adoptWidgetModule registers optional named metadata exports", () => {
  registry["lf-named-meta"] = {};
  const select = { items: () => ["a"] };
  adoptWidgetModule("lf-named-meta", {
    default: takes(),
    says: () => "hello",
    itemLabel: (key) => `item:${key}`,
    standIn: (key) => [key],
    select,
  });
  const meta = readAtom(widgetMetaAtom("lf-named-meta"));
  assert.equal(meta?.says?.(/** @type {any} */ ({}), readAtom), "hello");
  assert.equal(meta?.itemLabel?.("k", {}), "item:k");
  assert.deepEqual(meta?.standIn?.("k", {}), ["k"]);
  assert.equal(meta?.select, select);
});
