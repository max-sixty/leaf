/* What an owner that files its keys under its scope's name (dom/keyboard/key-scopes.js,
   `KeyScopeHere`) has the keyboard run, however soon it changes them, takes another name
   or goes. */
import "./page-inputs.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BrowserHost,
  Command,
  Component,
  Effect,
  Fiber,
  Html,
  Layer,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { KEY_SCOPE } from "/runtime/dom/keyboard/key-location.js";
import { KeyScopeHere } from "/runtime/dom/keyboard/key-scopes.js";
import { Keys, keyboardProviders } from "/runtime/dom/keyboard/keyboard.js";

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
/** Wait until `done` holds, or two seconds, so that a loaded machine only takes longer.
 * @param {() => unknown} done */
async function until(done) {
  const end = Date.now() + 2000;
  while (!done() && Date.now() < end) await settled();
}

/** A widget drawn as `key`, whose one command is `g` in the scope `name`.
 * @param {string} key @param {string} name @param {"runs" | "unavailable"} does */
const widget = (key, name, does) => ({ key, name, does });
const Stepped = UiSchema.TaggedEnum({
  Stepped: {},
  Pressed: { by: Schema.String },
});
/** Draw each of `steps`' widgets in turn, the first at once and each later one once its
 *  wait is over, with the user on a button in the scope `name`. Say which widget `g` runs.
 * @param {string} name
 * @param {readonly [Effect.Effect<unknown>, ...ReturnType<typeof widget>[]][]} steps
 * @param {() => void} [begin] called once the user is on the button */
async function runs(name, steps, begin) {
  const Step = Command.make("Step", { args: { at: Schema.Number } }, ({ at }) =>
    Effect.as(steps[at][0], Stepped.Stepped()),
  );
  const next = ($, model) =>
    steps[model.at + 1] ? $.set(model).run(Step.make({ at: model.at + 1 })) : model;
  const Owner = Html.component({
    name: "Owner",
    model: Schema.Struct({ at: Schema.Number, ran: Schema.String }),
    message: Stepped,
  }).make({
    init: ($) => next($, { at: 0, ran: "" }),
    update: {
      Stepped: ($) => next($, { ...$.model, at: $.model.at + 1 }),
      Pressed: ($, { by }) => ({ ...$.model, ran: by }),
    },
    view: (h, { at, ran }) =>
      contents(h, [
        h.button.key("on").attr(KEY_SCOPE, name).attr("data-at", `${at}`).children(ran),
        ...steps[at].slice(1).map(({ key, name: scope, does }) =>
          KeyScopeHere(h, {
            key,
            props: {
              scope: {
                scope,
                title: null,
                stands: "around",
                rows: [{ command: "widget.go", title: "Go", keys: ["g"], does }],
              },
            },
            onEmit: { Pressed: () => Stepped.Pressed({ by: key }) },
          }),
        ),
        Keys(h, { key: "root" }),
      ]),
  });
  const page = document.createElement("div");
  document.body.append(page);
  const root = Effect.runFork(
    Layer.launch(
      BrowserHost.mount(Owner.pipe(Component.provide(keyboardProviders)), {}, page),
    ).pipe(Effect.provide(documentRuntime.layer)),
  );
  await settled();
  const button = /** @type {HTMLButtonElement} */ (page.querySelector("button"));
  button.focus();
  await settled();
  begin?.();
  await until(() => button.dataset.at === `${steps.length - 1}`);
  await settled();
  button.dispatchEvent(
    new KeyboardEvent("keydown", { key: "g", bubbles: true, cancelable: true }),
  );
  await until(() => button.textContent);
  const ran = button.textContent;
  await Effect.runPromise(Fiber.interrupt(root));
  page.remove();
  return ran;
}

const NONE = Effect.void;
const TURN = Effect.promise(async () => {});
// A widget's rows can change before its first draw has settled.
for (const [name, when, ...steps] of [
  [
    "started",
    "from a Command of its init",
    [NONE, widget("one", "started", "unavailable")],
    [NONE, widget("one", "started", "runs")],
  ],
  [
    "mounted",
    "in the microtask after it mounts",
    [NONE, widget("one", "mounted", "unavailable")],
    [TURN, widget("one", "mounted", "runs")],
  ],
  [
    "renamed",
    "as its scope is renamed",
    [NONE, widget("one", "before", "unavailable")],
    [Effect.sleep(5), widget("one", "renamed", "unavailable")],
    [TURN, widget("one", "renamed", "runs")],
  ],
])
  test(`a widget whose keys change ${when} runs the keys it says`, async () => {
    assert.equal(await runs(name, steps), "one");
  });

// What a widget filed goes with it, so another's key under the name runs.
for (const [name, when, ...steps] of [
  [
    "middle",
    "is renamed twice, a microtask apart",
    [widget("one", "first", "unavailable")],
    [widget("one", "middle", "unavailable")],
    [widget("one", "last", "unavailable")],
  ],
  [
    "left",
    "is renamed and then goes",
    [widget("one", "first", "unavailable")],
    [widget("one", "left", "unavailable")],
    [],
  ],
  [
    "brief",
    "changes its keys as it starts and then goes",
    [],
    [widget("one", "brief", "runs")],
    [widget("one", "brief", "unavailable")],
    [],
  ],
  [
    "shared",
    "comes, changes and goes beside another",
    [widget("other", "shared", "unavailable")],
    [widget("other", "shared", "unavailable"), widget("one", "shared", "runs")],
    [widget("other", "shared", "unavailable"), widget("one", "shared", "unavailable")],
    [widget("other", "shared", "unavailable")],
    [],
  ],
])
  test(`a widget that ${when} leaves no keys behind`, async () => {
    let begin = () => {};
    const begun = Effect.promise(() => new Promise((resolve) => (begin = resolve)));
    const [first, second, ...rest] = steps;
    assert.equal(
      await runs(
        name,
        [
          [NONE, ...first],
          [begun, ...second],
          ...rest.map((widgets) => [TURN, ...widgets]),
          [Effect.sleep(5), widget("live", name, "runs")],
        ],
        () => begin(),
      ),
      "live",
    );
  });
