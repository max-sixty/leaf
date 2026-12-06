/* Semantic projection is a selector over the application root. */
import { selectPart } from "../../state/semantic-state.js";

export const currentProjectionAtom = selectPart(
  (root) => root.effective.projection,
).atom;
