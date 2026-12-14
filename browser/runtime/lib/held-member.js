/* Compiled from held-member.ts by build/typescript.mjs; edit that file. */ /* Which member a holder that shows one of its members shows once a revision changes
   them, by the members' keys before (`before`) and after (`after`): the one it held,
   where it still stands, else the first that came after it then and still stands, else
   the last. A holder's widget keeps the member it shows by its key and asks this only
   as its members change, so a reorder leaves the reader where they were and a removal
   moves them on rather than back to the start. */
export function heldMember(
  held               ,
  before                   ,
  after                   ,
)                {
  const standing = new Set(after);
  if (held === null || standing.has(held)) return held;
  const from = before.indexOf(held);
  const next =
    from < 0 ? undefined : before.slice(from + 1).find((key) => standing.has(key));
  return next ?? after.at(-1) ?? null;
}
