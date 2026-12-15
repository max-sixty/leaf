/* An element bound to a page data source draws nothing until the page has read its
   data, or settled offline without it. Its own file, since the page reads its data once per document: every other
   runtime test accepts data in the same process. */
import assert from "node:assert/strict";
import test from "node:test";
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { defineTestWidget } from "./test-widgets.mjs";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import {
  applicationState,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";

const settled = async () => {
  await whenApplicationPresented();
  await afterDraw(() => {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  await afterDraw(() => {});
};

test("a bound element draws its source only once the page has read it", async () => {
  adoptRegistry({
    $layer: { generation: "data-unread" },
    $modules: { "lf-listing": true, "lf-unbound": true },
    "lf-listing": {
      inputs: {
        rows: { source: "source", contract: "rows", property: "value" },
      },
    },
    "lf-unbound": {
      inputs: {
        rows: { source: "source", contract: "rows", property: "value" },
      },
    },
    $data: { contracts: { rows: { records: { items: "", key: "key" } } } },
  });
  const draws = [];
  for (const tag of ["lf-listing", "lf-unbound"]) {
    const Record = Mount.make(
      `Record:${tag}`,
      { args: { revision: Schema.NullOr(Schema.String) } },
      (_node, _args, changes) =>
        Stream.runForEach(changes, ({ revision }) =>
          Effect.sync(() => {
            draws.push([tag, revision]);
          }),
        ).pipe(Effect.as(Component.noop)),
    );
    const Widget = Html.component({
      name: tag,
      props: Schema.Struct({
        ...widgetProps,
        value: Schema.optional(Schema.Any),
      }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) => {
        const revision = h.props.value?.value?.[0]?.revision ?? null;
        return drawRoot(h, (root) =>
          root.children(
            h.span.onMount(Record({ revision })).children(revision ?? "no data"),
          ),
        );
      },
    });
    defineTestWidget(tag, Widget);
  }
  const tpl = document.createElement("template");
  tpl.innerHTML =
    '<lf-listing id="listing" source="deployments"></lf-listing>' +
    '<lf-unbound id="unbound"></lf-unbound>';
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(host, walkSource(tpl.content));
  try {
    await settled();
    // The widget draws its element anew once the page has read its source.
    const bound = () => host.querySelector("#listing");
    assert.ok(bound());
    // Before the state answer, an empty reading would say "no data" of a source no one
    // has read, and then move what it drew when the text came.
    assert.deepEqual(draws, [["lf-unbound", null]]);
    assert.equal(bound().textContent, "");

    // A first read that brought no state settles the page offline: no answer is coming,
    // so the source holds nothing, and the element says so.
    applicationState.setPhase("offline");
    await settled();
    assert.equal(bound().textContent, "no data");

    acceptData(
      {
        version: "first",
        sources: {
          deployments: {
            contract: "rows",
            revision: "r1",
            value: [{ key: "api", revision: "r1" }],
          },
        },
      },
      1,
    );
    await notifyDataSubscribers();
    await settled();
    assert.deepEqual(draws, [
      ["lf-unbound", null],
      ["lf-listing", null],
      ["lf-listing", "r1"],
    ]);
    assert.equal(bound().textContent, "r1");
    assert.equal(document.body.getAttribute("data-lf-data-version"), "first");
  } finally {
    tree.close();
    host.remove();
  }
});
