import "markdown-it";
import type { TokenSource } from "../runtime/shared/markdown.js";

declare module "markdown-it" {
  interface Token {
    /** Source facts produced by Leaf's parser instrumentation, separate from plugin metadata. */
    lfSource?: TokenSource;
  }
  interface StateInline {
    sourcePendingFrom?: number | null;
  }
}
