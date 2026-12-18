/* Margin entries a test or a tool contributes to the page's elements, as a widget's
   `Contribute` registers its own (features/contributions.ts). */
import { registerContribution } from "/runtime/check-api.js";

type Contribution = Parameters<typeof registerContribution>[0];
type Entry = NonNullable<ReturnType<Contribution["read"]>["entries"]>[number];

/** Register a contribution on each element `entries` names by id, holding the one
 *  entry given for it, keyed by its own `key` or else by the id. */
export function contribute(
  entries: Record<string, Omit<Entry, "key"> & { key?: Entry["key"] }>,
): void {
  for (const [id, entry] of Object.entries(entries)) {
    const target = document.getElementById(id);
    if (!target) throw new Error(`no element #${id} to contribute to`);
    registerContribution({
      key: `entry-${id}`,
      target,
      read: () => ({ entries: [{ ...entry, key: entry.key ?? id }] }),
      activate: () => {},
    });
  }
}

/** Whether the margin draws an entry for each element `ids` names. */
export function drawn(ids: readonly string[]): boolean {
  return ids.every((id) =>
    document.querySelector(`[data-lf-margin-for="${id}"] .lf-margin-entry`),
  );
}
