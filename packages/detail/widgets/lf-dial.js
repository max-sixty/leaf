/* Compiled from lf-dial.ts by build/typescript.mjs; edit that file. */ import { defineWidget } from "/runtime/effect-widget.js";
import { Dial } from "./dial.js";

export { Dial } from "./dial.js";

export default defineWidget("lf-dial", Dial, {
  kept: ["depth", "openGaps"],
});
