/* Virtual `/widgets/<tag>.js` ES module registration for inline widgets in Node runtime
   tests (`tests/runtime/dom.mjs`), so Seat tests exercise the same `Component.lazy` +
   `export default` loader path as served pages without adding a synchronous registry
   bypass to production runtime code. */
import { defineWidget } from "/runtime/effect-widget.js";

const TEST_WIDGETS = Symbol.for("leaf.testWidgets");

/** Register an already-defined page-local widget component as `/widgets/<tag>.js`. */
export function registerTestWidget(tag, component) {
  globalThis[TEST_WIDGETS].set(tag, component);
  return component;
}

/** Register an inline widget component for Node runtime tests as `/widgets/<tag>.js`. */
export function defineTestWidget(tag, component, options) {
  return registerTestWidget(tag, defineWidget(tag, component, options));
}
