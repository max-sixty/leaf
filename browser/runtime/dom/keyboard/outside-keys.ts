/* Asking for a command from code the document's root doesn't draw, as a notice's press or a
   finger on the page's controls does. The command's owner hears it as any other press. */
import { UiAtom } from "/vendor/effect-ui.js";
import { createStateAtom } from "../../base/state-atom.js";
import type { KeyAddress } from "./key-reading.js";
import type { KeyPress } from "./key-scopes.js";

const asked = createStateAtom<KeyPress | null>(null);
/** The last command asked for, which the document's root hears (keyboard.ts). */
export const AskedOutside = UiAtom.share(asked.atom, { name: "AskedOutside" });
/** Ask for the command at `to` with no key, or by `binding`. */
export const askKey = (to: KeyAddress, binding: string | null = null) =>
  void asked.set({ count: (asked.peek()?.count ?? 0) + 1, to, binding });
