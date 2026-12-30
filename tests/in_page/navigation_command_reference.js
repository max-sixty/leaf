/* Compiled from navigation_command_reference.ts by build/typescript.mjs; edit that file. */ /* The keys tests/e2e/browser/navigation/command-reference.spec.ts gives elements of its own
   (keyboard.ts, `giveKeys`), for the reference to list and run, and what their commands
   have run. */
import { giveKeys } from "./keyboard.js";

const recorded           = [];

/** What each run of a command given here recorded, in order. */
export function ran()           {
  return recorded;
}

/** Give `control` a command only its own scope offers, by a key nothing else binds. */
export function giveProjectedOnly(control             )       {
  giveKeys(control, {
    title: "On a projected-only control",
    rows: [
      {
        command: "test.projected-only",
        keys: ["Mod+Alt+0"],
        title: "Exercise the control scope",
      },
    ],
  });
}

/** Give `button` Record this place by F7, which records the address it runs at. */
export function giveRecorder(button             )       {
  giveKeys(button, {
    title: "Recording",
    rows: [
      {
        command: "test.record",
        keys: ["F7"],
        title: "Record this place",
        run: () => void recorded.push(location.hash),
      },
    ],
  });
}
