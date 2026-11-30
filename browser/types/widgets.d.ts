/* Native custom-element queries resolve the package class that owns the tag. */
interface HTMLElementTagNameMap {
  "lf-sample": import("../../packages/default/widgets/lf-sample.js").Sample;
  "lf-option": HTMLElement;
  "lf-column": HTMLElement;
  "lf-card": HTMLElement;
  "lf-trace": import("../../packages/playwright/widgets/lf-trace.js").TraceElement;
}
interface HTMLElementEventMap {
  "lf-trace-moment": CustomEvent<{ key: string }>;
}
