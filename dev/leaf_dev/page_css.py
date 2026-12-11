"""Page CSS that fixtures share, written as the authoring instructions write it.

`KEPT_IN_VIEW` is the grid of `skills/leaf/references/page-layout.md`, "A region kept
in view": a `main` with no Layout holding the body and then an `aside`, which sticks
beside the body from 50rem and stacks under it below that. A list in the `aside` that
carries `data-bound` scrolls within the window's height. The placement report's `grid`
page and the browser tests' pages pass it as their head.
"""

KEPT_IN_VIEW = """<style>
main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2rem;
  align-items: start; }
main > aside { --lf-bound: none; }
@media (width >= 50rem) {
  main { grid-template-columns: minmax(0, 1fr) 18rem; }
  main > aside { position: sticky; top: calc(var(--lf-top) + 1rem);
    --lf-bound: calc(100dvh - var(--lf-top) - 6rem); }
}
</style>"""
