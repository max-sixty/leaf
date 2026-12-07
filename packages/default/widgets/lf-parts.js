/* Compiled from lf-parts.ts by build/typescript.mjs; edit that file. */ /* lf-parts: a page's parts, each with a Layout of its own, one on screen at a time. The
 * tab set's component factory draws and runs them (lf-tabs.js, `createTabSet`). */
import { defineWidget } from "/runtime/effect-widget.js";
import { createTabSet } from "./lf-tabs.js";

export const PartsSet = createTabSet(true);

export default defineWidget("lf-parts", PartsSet);
