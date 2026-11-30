/* Compiled from lf-parts.ts by build/typescript.mjs; edit that file. */ /* lf-parts: a page's parts, each with a Layout of its own, one on screen at a time. The
 * tab set's component draws and runs them (lf-tabs.js, `TabSet`), whose header says how
 * they differ from a tab set. */
import { defineWidget } from "/runtime/effect-widget.js";
import { TabSet, tabSetInputs } from "./lf-tabs.js";

defineWidget("lf-parts", TabSet, {
  inputs: tabSetInputs(true),
  statics: { lfPatch: "members" },
});
