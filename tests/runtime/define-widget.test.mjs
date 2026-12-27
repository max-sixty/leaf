/* What `defineWidget` refuses, since nothing else in an author's path would say it. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { registry } from "/runtime/state/registry.js";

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

test("a widget's prop is one Leaf fills", () => {
  registry["lf-recipe"] = {
    attributes: { properties: { serves: { type: "string" } } },
    inputs: { steps: { property: "steps" } },
  };
  assert.throws(
    () => defineWidget("lf-recipe", takes("steps", "serves")),
    /<lf-recipe>'s prop "serves"; an attribute arrives as h\.props\.attrs\.serves/,
  );
  defineWidget("lf-recipe", takes("steps"));
  assert.throws(() => defineWidget("lf-recipe", takes("value")), /prop "value"/);
  registry["lf-recipe"].content = "data";
  defineWidget("lf-recipe", takes("value"));
});
