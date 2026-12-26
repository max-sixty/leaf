/* Virtual `/widgets/<tag>.js` ES module registration for inline widgets in runtime
   tests (`tests/runtime/dom.mjs`), so Seat tests exercise the same `Component.lazy` +
   `export default` loader path as served pages without adding a synchronous registry
   bypass to production runtime code. */
import { defineWidget } from "/runtime/effect-widget.js";

const TEST_WIDGETS = Symbol.for("leaf.testWidgets");
let registrations = 0;
const register = (tag, module) =>
  globalThis[TEST_WIDGETS].set(tag, { ...module, registration: ++registrations });

/** Register a raw ES module source string as `/widgets/<tag>.js` for loader tests. */
export function registerTestWidgetSource(tag, source) {
  register(tag, { source });
}

/** Register an already-defined page-local widget component as `/widgets/<tag>.js`. */
export function registerTestWidget(tag, component) {
  register(tag, { component });
  return component;
}

/** Register an inline widget component for runtime tests as `/widgets/<tag>.js`. */
export function defineTestWidget(tag, component, options) {
  return registerTestWidget(tag, defineWidget(tag, component, options));
}
