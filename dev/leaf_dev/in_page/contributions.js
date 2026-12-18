/* Compiled from contributions.ts by build/typescript.mjs; edit that file. */ /* Contributions a test or a tool stands on a page's elements, as a widget's `Contribute`
   registers its own (features/contributions.ts), and the one place their bookkeeping
   lives: each stands by its key, and is updated, withdrawn and its presses read by that
   key. A test file's own module builds the entries, typed by `Entry`, and stands them
   here (`stand`); Python updates, withdraws and reads them by key. */
import { registerContribution } from "/runtime/check-api.js";


/** What a contribution's reading declares (base/contribution-model.ts, `ReadingOptions`). */

/** One entry of a reading (base/contribution-model.ts, `EntryInput`). */






const standing = new Map                  ();

const standingAt = (key        ) => {
  const held = standing.get(key);
  if (!held) throw new Error(`no contribution stands under ${key}`);
  return held;
};

/** Stand a contribution keyed `key` on `target`, an element or the id of one, which the
 *  margin reads through `read` each time, so `update` republishes what it returns now.
 *  Each press of one of its entries is recorded, by its activation, for `presses`. One
 *  already standing under `key` is withdrawn first. */
export function stand(
  key        ,
  target                  ,
  read               ,
)       {
  if (standing.has(key)) withdraw(key);
  const element = typeof target === "string" ? document.getElementById(target) : target;
  if (!element) throw new Error(`no element #${String(target)} to contribute to`);
  const presses           = [];
  const registration = registerContribution({
    key,
    target: element,
    read,
    activate: (activation) => void presses.push(activation),
  });
  standing.set(key, { registration, presses });
}

/** Have the contribution under `key` read again, putting the user on the entry `focus`
 *  names where given, as a contributor hands the user on with its update. */
export function update(key        , focus                = null)       {
  standingAt(key).registration.update({ focus });
}

/** Withdraw the contribution under `key`. */
export function withdraw(key        )       {
  standingAt(key).registration.unregister();
  standing.delete(key);
}

/** Each activation a press of the contribution under `key` ran, in order. */
export function presses(key        )           {
  return standingAt(key).presses;
}

/** Whether the margin draws an entry for each element `ids` names. */
export function drawn(ids                   )          {
  return ids.every((id) =>
    document.querySelector(`[data-lf-margin-for="${id}"] .lf-margin-entry`),
  );
}

/** A control the catalogue of `leaf-dev margin-entries` chooses: the element it stands
 *  on, its words, the icon or glyph it wears, how it behaves, where its row ranks it,
 *  its tone, whether it is an open disclosure, and the count it wears, null for none. */












/** Stand each of `controls` on its element, keyed `entry-<id>`, its entry keyed by the
 *  element's id. */
export function contributeControls(controls                    )       {
  for (const control of controls) {
    const entry        = {
      key: control.id,
      label: control.label,
      icon: control.icon,
      glyph: control.glyph,
      behavior: control.behavior,
      rank: control.rank,
      tone: control.tone,
      relation: control.expanded
        ? { kind: "element", id: control.id, expanded: true }
        : null,
    };
    if (control.count !== null) entry.count = control.count;
    stand(`entry-${control.id}`, control.id, () => ({ entries: [entry] }));
  }
}
