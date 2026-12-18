/* The keys tests/browser/navigation/test_key_scopes.py gives elements of its own
   (keyboard.ts, `giveKeys`), and what their presses ran. A run of most commands here
   counts in its element's `data-runs`, which the test reads with `expect`. */
import { giveKeys } from "./keyboard.js";

const counted = (element: HTMLElement) => () => {
  element.dataset.runs = String(Number(element.dataset.runs ?? 0) + 1);
};

/** Give `element` one command that each of `keys` runs. */
export function countRuns(element: HTMLElement, keys: readonly string[]): void {
  giveKeys(element, {
    title: "Counted",
    rows: [
      { command: "test.counted", keys, title: "Count a run", run: counted(element) },
    ],
  });
}

/** Give `element` a command of its own for each of `keys`, titled `Run outer <key>`. */
export function giveOuterKeys(element: HTMLElement, keys: readonly string[]): void {
  giveKeys(element, {
    title: "Outer scope",
    rows: keys.map((key) => ({
      command: `test.outer-${key.toLowerCase()}`,
      keys: [key],
      title: `Run outer ${key}`,
      run: counted(element),
    })),
  });
}

/** Give `element` a command `key` would run, which can't run now. */
export function giveDeadKey(element: HTMLElement, key: string): void {
  giveKeys(element, {
    title: "Inner scope",
    rows: [
      {
        command: `test.inner-${key.toLowerCase()}`,
        keys: [key],
        title: `Run inner ${key}`,
        does: "unavailable",
        run: counted(element),
      },
    ],
  });
}

/** Give `slider` a command of its own on ArrowDown, which sets it to 75. */
export function setByArrowDown(slider: HTMLInputElement): void {
  giveKeys(slider, {
    title: "Exact control",
    rows: [
      {
        command: "test.control",
        keys: ["ArrowDown"],
        title: "Work this control",
        run: () => {
          slider.value = "75";
        },
      },
    ],
  });
}

/** Give `button` one of the repeated controls: F3 for `Work <label>`, and on the
 *  control labelled `Second`, F6 for a command no other control has. */
export function giveRepeatedControl(button: HTMLElement, label: string): void {
  giveKeys(button, {
    title: "Repeated controls",
    rows: [
      {
        command: "test.repeated",
        keys: ["F3"],
        title: `Work ${label}`,
        run: counted(button),
      },
      ...(label === "Second"
        ? [
            {
              command: "test.second-only",
              keys: ["F6"],
              title: "Work only the second",
              run: counted(button),
            },
          ]
        : []),
    ],
  });
}

/** Give `button` an Escape step that runs once: as it runs, its owner declares it
 *  unavailable. */
export function giveOneStep(button: HTMLElement): void {
  const declare = (does: "runs" | "unavailable") =>
    giveKeys(button, {
      title: "Inside the dialog",
      rows: [
        {
          command: "test.inner",
          keys: ["Escape"],
          title: "Take the inner step",
          does,
          run: () => {
            counted(button)();
            declare("unavailable");
          },
        },
      ],
    });
  declare("runs");
}

const recorded: string[] = [];

/** Give `button` two commands by F2: First meaning, which runs, and Second meaning,
 *  which does what `second` says. A run records the button's id and its meaning. */
export function giveTwoMeanings(
  button: HTMLElement,
  second: "runs" | "unavailable",
): void {
  const record = (what: string) => () => void recorded.push(`${button.id} ${what}`);
  giveKeys(button, {
    title: button.id,
    rows: [
      {
        command: "test.first",
        keys: ["F2"],
        title: "First meaning",
        run: record("first"),
      },
      {
        command: "test.second",
        keys: ["F2"],
        title: "Second meaning",
        does: second,
        run: record("second"),
      },
    ],
  });
}

/** What the commands `giveTwoMeanings` gave have run, in order. */
export function ran(): string[] {
  return recorded;
}
