/* Compiled from version_picker.ts by build/typescript.mjs; edit that file. */ /* The page's versions, as the panel's version picker moves between them. */
import { showLatest } from "/runtime/check-api.js";

/** Run what Open latest runs (features/version.ts, `showLatest`), which moves no focus. */
export function openLatest()       {
  showLatest();
}
