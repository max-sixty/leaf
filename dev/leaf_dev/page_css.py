"""Page CSS that fixtures share, written as the authoring instructions write it.

`KEPT_IN_VIEW` is the grid of `skills/leaf/references/page-layout.md`, "A region kept
in view": a `main` with no Layout holding a `header` across both tracks, the body and
then an `aside`, which sticks beside the body from 50rem on screen and stacks under it
below that and on paper. The `aside` ends within the window, and the block in it that
carries `data-bound` alone shrinks to the room left and scrolls there. The placement
report's `grid` page and the browser tests' pages pass it as their head.
"""

KEPT_IN_VIEW = """<style>
main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2rem;
  align-items: start; }
main > header { grid-column: 1 / -1; }
main > aside [data-bound] { --lf-bound: none; }
@media screen and (width >= 50rem) {
  main { grid-template-columns: minmax(0, 1fr) 18rem; }
  main > aside { position: sticky; top: calc(var(--lf-top) + 1rem); display: flex;
    flex-direction: column; max-block-size: calc(100dvh - var(--lf-top) - 2rem); }
  main > aside > :not([data-bound]) { flex-shrink: 0; }
}
</style>"""
