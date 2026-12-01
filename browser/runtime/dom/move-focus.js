/* Compiled from move-focus.ts by build/typescript.mjs; edit that file. */ /* Leaf's focus accounting around the portable DOM mover. Install before any runtime
   render; off Leaf the browser owns focus and native state-preserving moves. */
import { installMoveFocus } from "./dom-move.js";
import { holdFocus } from "./focus-holds.js";
import { watchCurrentLocationIn } from "./focus.js";

installMoveFocus({ hold: holdFocus, watch: watchCurrentLocationIn });
