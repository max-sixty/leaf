/* Compiled from navigation_command_reference.ts by build/typescript.mjs; edit that file. */ /* The keys tests/e2e/browser/navigation/command-reference.spec.ts gives elements of its own
   (keyboard.ts, `giveKeys`), for the reference to list and run, and what their commands
   have run. */
import { giveKeys } from "./keyboard.js";

const recorded           = [];
const record = (what        ) => () => void recorded.push(what);

/** What each run of a command given here recorded, in order: a word of its own, or
 *  where it ran (`giveSharedAct`, `giveRecorder`). */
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

/** Give `control` two commands on F8, of which only `phase`'s runs; a run writes its
 *  phase to the control's `data-ran`. */
export function offerChanging(control             , phase                    )       {
  giveKeys(control, {
    title: "Changing commands",
    rows: (["first", "second"]         ).map((one) => ({
      command: `test.changing.${one}`,
      keys: ["F8"],
      title: `Run the ${one} changing command`,
      does: one === phase ? "runs" : "unavailable",
      run: () => {
        control.dataset.ran = one;
      },
    })),
  });
}

/** Give `outer`, the box around the inner control, `x` and `y` for Run outer, `z` for
 *  a note the browser answers, and F8 for Run shared. */
export function giveOuterBox(outer             )       {
  giveKeys(outer, {
    title: "In the outer box",
    rows: [
      {
        command: "test.outer",
        keys: ["x", "y"],
        title: "Run outer",
        run: record("outer"),
      },
      { command: "test.outer.note", keys: ["z"], title: "Outer note", does: "browser" },
      {
        command: "test.shared",
        keys: ["F8"],
        title: "Run shared",
        run: record("shared"),
      },
    ],
  });
}

/** Give `inner`, under the outer box's title, `x` and `z` for Run inner, and the outer
 *  box's Run shared on F9, which can't run. */
export function giveInnerControl(inner             )       {
  giveKeys(inner, {
    title: "In the outer box",
    rows: [
      {
        command: "test.inner",
        keys: ["x", "z"],
        title: "Run inner",
        run: record("inner"),
      },
      {
        command: "test.shared",
        keys: ["F9"],
        title: "Run shared",
        does: "unavailable",
        run: record("dead shared"),
      },
    ],
  });
}

/** Give `element` the command `test.act` by F7, as `Run <where> act`, from a scope
 *  titled for the box or the control. */
export function giveAct(element             , where                   )       {
  giveKeys(element, {
    title: where === "outer" ? "In the box" : "On the control",
    rows: [
      {
        command: "test.act",
        keys: ["F7"],
        title: `Run ${where} act`,
        run: record(where),
      },
    ],
  });
}

/** Give `element` the one declaration of Act here by F8, which records the id of the
 *  element focus is on as it runs, or `BODY`. */
export function giveSharedAct(element             )       {
  giveKeys(element, {
    title: "Shared",
    rows: [
      {
        command: "test.shared-act",
        keys: ["F8"],
        title: "Act here",
        run: () => void recorded.push(document.activeElement?.id || "BODY"),
      },
    ],
  });
}

/** Give `button` Act again by F7, afresh each call. */
export function giveActAgain(button             )       {
  giveKeys(button, {
    title: "Again",
    rows: [
      { command: "test.again", keys: ["F7"], title: "Act again", run: record("again") },
    ],
  });
}

/** Give `outer` arrows the browser answers under the label `← →`, Seven by F7 and an
 *  Eight by F8 that can't run. */
export function giveOuterKeycaps(outer             )       {
  giveKeys(outer, {
    title: "Outer box",
    rows: [
      {
        command: "test.arrows",
        keys: ["ArrowLeft", "ArrowRight"],
        label: "← →",
        title: "Move along",
        does: "browser",
      },
      { command: "test.seven", keys: ["F7"], title: "Seven", run: record("F7") },
      {
        command: "test.eight",
        keys: ["F8"],
        title: "Eight",
        does: "unavailable",
        run: record("F8"),
      },
    ],
  });
}

/** Give `inner` a command of its own by ArrowLeft. */
export function giveInnerLeft(inner             )       {
  giveKeys(inner, {
    title: "Inner control",
    rows: [
      {
        command: "test.left",
        keys: ["ArrowLeft"],
        title: "Inner left",
        run: record("left"),
      },
    ],
  });
}

/** Give `button` Labelled act by `z` and F9, under the label `z / F9`. */
export function giveLabelled(button             )       {
  giveKeys(button, {
    title: "Labelled",
    rows: [
      {
        command: "test.labelled",
        keys: ["z", "F9"],
        label: "z / F9",
        title: "Labelled act",
      },
    ],
  });
}

/** Give `dialog` a row naming the Escape the browser answers there, which closes it. */
export function giveBrowserEscape(dialog             )       {
  giveKeys(dialog, {
    title: "In the external dialog",
    rows: [
      {
        command: "test.dismiss",
        keys: ["Escape"],
        title: "Dismiss external dialog",
        does: "browser",
      },
    ],
  });
}

/** Give `element` the command `test.press`, Press it: by F8 from the box around the
 *  control, and by no key on the control itself. */
export function givePress(element             , where                   )       {
  giveKeys(element, {
    title: where === "outer" ? "Outer box" : "On the control",
    rows: [
      {
        command: "test.press",
        keys: where === "outer" ? ["F8"] : [],
        title: "Press it",
        run: record(where),
      },
    ],
  });
}

/** Take back any keys given to `element` by `giveKeys`. */
export function clearKeys(element             )       {
  giveKeys(element, null);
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
