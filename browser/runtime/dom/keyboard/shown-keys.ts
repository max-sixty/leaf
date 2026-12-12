/* What the keys do now, for whatever shows them: `?`, a tooltip, a badge, and the
   `aria-keyshortcuts` of a control.

   Each shows the reading the listener runs (keyboard.ts), so a control names only a key
   that would run it, and names it by the command's address: where two commands on a page
   declare one key, the one it runs shows it and the other doesn't. The reading follows
   the user, so a control shows its keys while the user is where they work. */
import { Atom, Component, Equal, Html, Schema, UiAtom } from "/vendor/effect-ui.js";
import type { AtomRead } from "../../base/state-atom.js";
import { ariaBindings } from "./bindings.js";
import { KEY_SCOPE } from "./key-location.js";
import { KeyScopeAddress, type KeyInput, type KeyReading } from "./key-reading.js";

const keyboardWritable = Atom.make<{ input: KeyInput; reading: KeyReading } | null>(
  null,
).pipe(Atom.keepAlive);
/** The keyboard's reading, as `Keys` keeps it (keyboard.ts), for a reader that follows
 *  only part of it or that the document's root doesn't draw. */
export const KeyboardMirror = UiAtom.share(keyboardWritable, {
  name: "KeyboardMirror",
});
/** The keyboard's reading, or null before the document's root stands. */
export const keyReading = (get: AtomRead) => get(keyboardWritable);

/** The keys that run each command of a scope where the user is now, by the command, and
 *  of the question its owner asks (`answers`). */
type ScopeBindings = Readonly<Record<string, readonly string[]>>;
const ScopeAt = Schema.Struct({
  ...KeyScopeAddress.fields,
  answers: Schema.optional(KeyScopeAddress),
});
type ScopeAt = typeof ScopeAt.Type;
const scopeBindings = Atom.family(({ scope, of, answers }: ScopeAt) =>
  Atom.make((get): ScopeBindings => {
    const keys: Record<string, string[]> = {};
    const at = (to: KeyScopeAddress, address: KeyScopeAddress) =>
      to.scope === address.scope && to.of === address.of;
    for (const { binding, to } of keyReading(get)?.reading.bindings ?? [])
      if (at(to, { scope, of }) || (answers && at(to, answers)))
        (keys[to.command] ??= []).push(binding);
    return keys;
  }).pipe(Atom.withEquality(Equal.equals)),
);
/** One member for each scope, so a move redraws only what shows a key it changed. */
export const ScopeBindings = UiAtom.family(scopeBindings, { name: "ScopeBindings" });

/** The keys a scope's elements show. `scope` names the scope on the element its commands
 *  work in; `control` says on an element which keys run `commands` there, or any of the
 *  scope's where it names none, and which command it is where it names one; `keys` gives
 *  a command's keys for a badge or a tooltip.
 *  `answers` is the address of the question its owner asks, whose commands' keys these
 *  give too (records/obligations/view-elements.ts, `questionScope`). */
export const ScopeKeys = Html.component({
  name: "ScopeKeys",
  props: ScopeAt,
  model: Schema.Null,
  message: Schema.Never,
  reads: { bindings: { provider: ScopeBindings, select: (_model, at) => at } },
}).make({
  init: () => null,
  update: {},
  parts: (p) => {
    const keys = (command: string) => p.reads.bindings[command] ?? [];
    return {
      keys,
      scope: p.part((element) => element.attr(KEY_SCOPE, p.props.scope)),
      // A control one command presses names it (`data-lf-command`), so Go-to's chip on
      // the control wears that command's key (go-to-sequence.ts, `namedKey`).
      control: p.part((element, ...commands: string[]) => {
        const shown = commands.length ? commands : Object.keys(p.reads.bindings);
        return element
          .attr(
            "aria-keyshortcuts",
            shown.flatMap(keys).flatMap(ariaBindings).join(" ") || undefined,
          )
          .attr("data-lf-command", commands.length === 1 ? commands[0] : undefined);
      }),
    };
  },
});
export type ScopeKeysParts = Component.Headless.Parts<typeof ScopeKeys>;
