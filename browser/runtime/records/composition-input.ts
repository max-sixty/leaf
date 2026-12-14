/* What a view that draws its own text field asks of the composition input it wires
   (annotations/composing/input.js, `wireInput`): the options it passes and the seam the
   wiring hands back. A thread's reply box and a message's rewrite wire their own fields
   from below the composer, so the contract is named here. */

import type { AtomRead } from "../base/state-atom.js";
import type { KeyRow } from "../dom/keyboard/key-reading.js";
import type { Atom, Html } from "/vendor/effect-ui.js";
import type { DraftDrawing } from "../../types/domain.js";
import type { View } from "effect/ui";

/** A field that may follow the page: a value, or a function of the page read through the
 *  `get` it is given, so whatever reads the field reads it again as what it read moves. */
export type Cell<T> = T | ((get: AtomRead) => T);
/** What a field holds as data another field takes up: its words, with whatever else its
 *  kind keeps, as `<leaf-text>` keeps its caret and undo history
 *  (annotations/composing/text-field.js, `FieldHeld`). */
export type HeldField = { readonly text: string };

/** The text field the wiring takes, a `leaf-text` (annotations/composing/text-field.js),
 * by what the wiring reads of it and does to it. */
export type InputField = HTMLElement & {
  value: string;
  placeholder: string;
  readOnly: boolean;
  edit: (text: string) => void;
  record: (
    undo: (host: HTMLElement) => void,
    redo: (host: HTMLElement) => void,
  ) => void;
  restartHistory: () => void;
  putAhead: (words: string) => void;
  readonly held?: HeldField;
  adopt?(held: HeldField): void;
};
export type Sender = (
  text: string,
  raw: string,
  stillCurrent: () => boolean,
  typed: string,
  alternate: boolean,
) => unknown;
export type BoxPress = { word: string; keys: readonly string[]; run: () => unknown };
/** How a box's owner draws words of its own in the placeholder, as the panel's field
 *  draws a held key's chip, from the words' data: one function for the owner's life,
 *  which draws no handler. */
export type HintView<D> = (h: Html.H<never>, data: D) => View.Input<never>;
/** Words of the owner's own, which the placeholder draws with `view` and compares as
 *  `data`, so equal words draw nothing. Made with `hint`, which checks that the two go
 *  together (annotations/composing/field-frame.js). */
export type Hint = { readonly view: HintView<unknown>; readonly data: unknown };
/** Words a box's placeholder says: plain words, or the owner's own. */
export type HintWords = string | Hint;
export type InputOptions = {
  hint: Cell<string>;
  hintParts?: (() => HintWords | null) | null;
  hintLead?: () => HintWords | null;
  enters?: () => string | BoxPress | null;
  accessibleName?: Cell<string> | null;
  closed?: (get: AtomRead) => boolean;
  cornerAtRest?: () => boolean;
  save: (value: string) => unknown;
  send: Sender;
  sendClass?: string;
  sends: Cell<string>;
  action?: Cell<string>;
  altLabel?: Cell<string | null>;
  allowsMedia?: () => true | string;
  busy?: () => boolean;
  hasContent?: (raw: string) => boolean;
  drawing?: {
    read: () => DraftDrawing | null;
    target: () => Element | null;
    replace: (drawing: DraftDrawing | null) => unknown;
    undoStroke: () => unknown;
    remove: () => unknown;
  } | null;
  /** Keys the box answers on its words beyond sending (key-reading.js, `KeyRow`), as they
   *  stand now in `box`, read through `get`, and what a press of one does. */
  keys?: {
    rows: (get: AtomRead, box: InputSync) => readonly KeyRow[];
    press: (command: string) => unknown;
  } | null;
  /** Additional submit bindings beyond Enter / Mod+Enter (such as Mod+s in editors). */
  extraSubmitKeys?: readonly string[];
  submitIn?: HTMLElement | null;
  sentMedia?: boolean;
  fieldNodes?: readonly Element[];
  lasting?: boolean;
  /** Shared dictation session key across surfaces of one logical draft, such as a
   *  thread reply whose editor remounts as its thread moves between surfaces. */
  dictationKey?: string;
};
/** An image upload a box started whose bytes haven't all reached the server: the paths
 *  the server gives them, the user's word on seeing the image once it lands, and whether
 *  another draft has come to the box since, which leaves the image nowhere to land. The
 *  box holding it shows it busy and lands it; a box that goes hands it to the next
 *  (`handOver`, `takeOver`), and the box that lands it says whether it attached
 *  (`settle`), which `landed` answers. */
export type PendingUpload = {
  readonly paths: Promise<readonly (string | null)[]>;
  readonly mayReveal: () => boolean;
  readonly landed: Promise<boolean>;
  readonly settle: (attached: boolean) => void;
  moved: boolean;
};
export type InputSync = {
  (): void;
  cancelDictation: () => void;
  value: () => string;
  closed: (get: AtomRead) => boolean;
  hasMedia: () => boolean;
  arrive: () => void;
  load: (value: string, prepended?: string) => void;
  button: () => HTMLButtonElement | null;
  composition: () => { field: HTMLElement | null; frame: HTMLElement };
  addMedia: (images: readonly Blob[]) => Promise<boolean>;
  // The upload this box holds, which it lets go of as it goes, and one it takes up from
  // the box that went.
  handOver: () => PendingUpload | null;
  takeOver: (upload: PendingUpload) => void;
  writingAtom: Atom.Atom<boolean>;
  // Whether the box holds no words, read through `get`.
  empty: (get: AtomRead) => boolean;
  // The box's frame and its key while its words cover its placeholder, read through `get`.
  covered: (get: AtomRead) => { frame: HTMLElement; key: HTMLElement } | null;
};
export type WireInput = (field: InputField, options: InputOptions) => InputSync;

/** Where a wired field carries its seam (`InputSync`). A reader outside the composer
 *  reaches the seam through it without loading the composer, and so without defining
 *  `leaf-text`, as the page's key vocabulary does (panel/page-keys/go-to-sequence.js). */
export const INPUT_DRAFT = Symbol("composition draft");
type Wired = (Element & { [INPUT_DRAFT]?: InputSync }) | null | undefined;
// Ask a wired field to paint again, as its own `sync()` does, where what its hint or
// name reads has changed and the caller holds the field rather than its wiring.
export const syncInput = (ta: Wired) => ta?.[INPUT_DRAFT]?.();
// Whether a wired box takes no words now (`closed`), as the panel's field while a
// stance stands. It asks `closed` rather than `readOnly`, which an upload in flight
// also sets on a box that `c` may still move to another passage.
export const takesNoWords = (get: AtomRead, ta: Wired) =>
  Boolean(ta?.[INPUT_DRAFT]?.closed(get)) ||
  Boolean(ta?.hasAttribute("data-lf-closed"));
