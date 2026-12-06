/* Compiled from state.ts by build/typescript.mjs; edit that file. */ /* Semantic projection and durable provenance origins, derived once over the application
   root and shared by projection presentation and widget Seats. */
import { Atom } from "/vendor/effect-ui.js";
import { projectionOrigins } from "../../state/projection/model.js";
import { selectPart } from "../../state/semantic-state.js";
import { authoredStatesAtom } from "./authored.js";

export const currentProjectionAtom = selectPart(
  (root) => root.effective.projection,
).atom;

export const projectionOriginsAtom = Atom.make((get) =>
  projectionOrigins(get(authoredStatesAtom), get(currentProjectionAtom)),
);
