# Svelte rows stop updating after the array is replaced

Upstream: svelte pull request 18815, merged 22 December 2026.

**The cause.** An effect with no dependencies and no cleanup is taken out of the effect tree
after its first run, by `unlink_effect`, which leaves the effect's own `prev` and `next`
pointing at its old neighbours. A derived that created the effect (here `{@const}`) still
holds it, and destroys it when it runs again. That unlinks it a second time, by the stale
pointers, and cuts live effects after it out of the list, so nothing reaches them again.

**Places a full fix reaches.** P1, one place: the second unlinking must do no harm, whether
by clearing the pointers in `unlink_effect`, by not unlinking an effect already out, or by
the derived letting go of the effect when it is pruned.

**What decides it.** The three samples in `samples/`, each in the DOM and hydrated:
`decide-attachment-rows` is upstream's, `decide-three-rows` adds, reverses and changes rows,
and `decide-derived-helper` has the same fault with no list, attachment or `{@const}`.

**Wrong or narrow fixes.** One in the `{#each}` block, in `{@const}` or in attachments:
`decide-derived-helper`. Never pruning such an effect mends the symptom and costs memory; the
tests pass it, and the project's own may not. Destroying nothing in the derived:
`decide-attachment-rows` checks that each cleanup runs once.
