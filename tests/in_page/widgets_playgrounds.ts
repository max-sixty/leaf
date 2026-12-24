/* What tests/e2e/browser/widgets/playgrounds.spec.ts reads inside the page. */
import { readWidget } from "/runtime/check-api.js";

/** The value `field` holds in the settings the page reads `playground` as tuned to, or
 *  null before any tune. */
export function tunedValue(playground: Element, field: string): unknown {
  const tune = readWidget(playground).state["tune"];
  const values: unknown = tune?.detail?.["values"];
  return values && typeof values === "object" ? Reflect.get(values, field) : null;
}
