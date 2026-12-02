/* What an element declares its preview adds, as its `lfPreview(route)`, which
   annotations/preview.js reads and draws (its header says what each field shows). Any
   module may declare one, so the declaration's shape stands here, below them all.

   A word is said by no one (a string), by its speaker (base/voice.js, `Said`), as a DOM
   node, or, where Leaf's chrome gives a line marks of its own, as the turn a thread's
   line wears or a place's excerpt, drawn by an Effect UI view function the face calls
   with its builder (`Draw`). A run of words may nest runs. */

import type { View } from "effect/ui";
import type { Html } from "/vendor/effect-ui.js";
import type { Box } from "./box.js";
import type { KeyPart, Said } from "./voice.js";
export type Draw = (h: Html.H<never>) => View.Input<never>;
type Word = string | Said | KeyPart | Node | Draw;
export type Words = Word | readonly Words[];
export type Presses = readonly (readonly string[])[];
export type Line = Words | null | undefined | false;
export type List = { items: readonly Words[]; more: (count: number) => Words };
export type Preview = {
  name?: Words | null;
  keys?: Presses;
  detail?: readonly Line[];
  list?: List | null;
  at?: Element | Box | null;
  about?: Element | null;
  excerpt?: boolean;
  surface?: HTMLElement | null;
};
export type Declared = Preview | null | undefined | false;
export type Route = "pointer" | "focus" | "hold";
export type Read = (route: Route) => Declared;
export {};
