/** What the user does on another device or tab, in answers. */
import type { Arrival } from "../matrix.ts";
import { device, has } from "./on.ts";

export const DEVICE_ANSWERS: readonly Arrival[] = [
  {
    name: "answers the question",
    from: "device",
    fits: has("question"),
    sets: ({ words }) => !words,
    land: (rig) =>
      device(rig, {
        kind: "action",
        widget: rig.subject.question!.widget,
        verb: "choose",
        detail: { value: [rig.subject.question!.option] },
        answered: true,
      }),
  },
];
