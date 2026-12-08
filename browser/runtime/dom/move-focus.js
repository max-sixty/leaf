/* Compiled from move-focus.ts by build/typescript.mjs; edit that file. */ /* Leaf's focus accounting around the DOM mover (dom-move.js). Install before any
   runtime render. */
import { installMoveFocus } from "./dom-move.js";
import { holdFocus } from "./focus-holds.js";
import { watchCurrentLocationIn } from "./focus.js";

installMoveFocus({ hold: holdFocus, watch: watchCurrentLocationIn });
