/* The page's recording (host/recorder.ts), which says nothing on the page. */
import { recorderAtom, until } from "/runtime/check-api.js";

/** Settles once the page records. */
export const recording = () => until((get) => get(recorderAtom)).then(() => true);
