/* Virtual `/widgets/<tag>.js` ES module registration for inline widgets in runtime
   tests (`tests/runtime/dom.mjs`), so Seat tests exercise the same `Component.lazy` +
   `export default` loader path as served pages without adding a synchronous registry
   bypass to production runtime code. */
import { testWidgets } from "./dom.mjs";

let registrations = 0;
const register = (tag, module) =>
  testWidgets.set(tag, { ...module, registration: ++registrations });

/** Register a raw ES module source string as `/widgets/<tag>.js` for loader tests. */
export function registerTestWidgetSource(tag, source) {
  register(tag, { source });
}

/** Register an inline widget component for runtime tests as `/widgets/<tag>.js`. */
export function defineTestWidget(tag, component, options) {
  register(tag, { component, options });
  return component;
}

/** Associate each of `widgets`, elements a test wrote itself, with its Source, the `data`
 *  it draws and its module's `standIn` export, as its seat does (host/widget-host.js). */
export function seatWidgets(widgets, standIn, data = {}) {
  for (const element of widgets)
    element.lfDrawn = {
      source: { tag: element.localName, key: element.id, attrs: {}, children: [] },
      widget: { data, standIn },
    };
}
