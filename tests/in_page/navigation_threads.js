/* Compiled from navigation_threads.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/navigation/test_threads.py reads inside the page. */
import { walkOrigin } from "/runtime/check-api.js";

/** Whether the walk goes on from the place with `id`. */
export function walkGoesOnFrom(id        )          {
  return walkOrigin().place?.id === id;
}
