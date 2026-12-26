/* Compiled from person-reading.ts by build/typescript.mjs; edit that file. */ /* Whether a person is reading this page: what everything the page sends as evidence of
   the user's attention asks before it sends. That is the messages marked `read`
   (records/thread/read.js), the revision `seen` (host/since-seen.js) and the reader
   snapshot (panel/reader.js).

   A browser that a script drives (`navigator.webdriver`), such as the one an agent
   opens to check its work, shows the page to nobody. So messages it shows stay marked
   unread there, and it names no changes since the user's last visit. A visitor to
   leaf.page has no private page to record anything in until they act, so theirs counts
   once the session is active (server-client.js, `onSessionActive`).

   What anyone does on the page, such as a comment or a choice, is sent whatever this
   says, since an agent may act for the user from a browser it drives. The interaction
   trace (interaction-log.js) doesn't ask either: it records what each browser drew and
   was given, whoever was there.

   A test or tool whose browser stands in for the user's says so with `stand_for_person`
   (dev/leaf_dev/browser.py). */
import { getService } from "../base/document-context.js";
import { frameVisibility } from "../base/frame-visibility.js";
import { ServerClient } from "./server-client.js";

/** Whether a person's browser has the page on screen, perhaps beside the window they
 *  are working in. */
export const personSeesPage = () =>
  navigator.webdriver !== true &&
  getService(ServerClient).sessionIsActive() &&
  document.visibilityState === "visible" &&
  frameVisibility()?.visible !== false;

/** Whether a person is in the page: it is on their screen and its window has focus. A
 *  browser standing beside the terminal they type into is seen but not read. */
export const personIsReading = () => personSeesPage() && document.hasFocus();
