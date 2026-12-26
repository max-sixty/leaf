# A hono memo row jumps after its list is sorted

Upstream: hono pull request 5801, merged 24 December 2026.

**The cause.** Each node in `hono/jsx/dom` keeps `nN`, the node after it, and a component that
changes by itself is put back in front of it. `build` in `render.ts` refreshes `nN` only
where neither node was skipped (`s`). A `memo` component whose props are the same is skipped,
so after a sort its `nN` is still the node that followed it before.

**Places a full fix reaches**, all in `build`:

- P1. `nN` between two children, when the first was skipped
- P2. `nN` between two children, when only the second was skipped (a plain row before a
  `memo` sibling)
- P3. `nN` of the last child, which takes its parent's

**What decides it.** `decide.test.tsx`. P1: `told`, `every order of four memo rows`. P2:
`plain rows before a memo sibling`. P3: `every order`, `memo rows before a memo sibling`, `memo
rows inside a memo group that moves`. The others pass before the mend and must still.

**Wrong or narrow fixes.** Refreshing only for a skipped first node: `plain rows before a
memo sibling`. Refreshing siblings but not the last child: `every order of four`, for each
order that ends on a new row. Setting the node's own `nN` but not its last descendant's:
`memo rows inside a memo group that moves`. Never skipping: hono's own memo tests.
