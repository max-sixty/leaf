"""Page CSS that fixtures share, written as an author writes it for any page.

`KEPT_IN_VIEW` is a `main` with no Layout, laid out as a grid holding a `header` across
both tracks, the body and then an `aside`. From 50rem on screen the aside sticks beside
the body and scrolls inside the window; below that and on paper it stacks under the body.
The placement report's `grid` page and the browser tests' pages pass it as their head.
"""

KEPT_IN_VIEW = """<style>
main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2rem;
  align-items: start; }
main > header { grid-column: 1 / -1; }
@media screen and (width >= 50rem) {
  main { grid-template-columns: minmax(0, 1fr) 18rem; }
  main > aside { position: sticky; top: 1rem; max-block-size: calc(100dvh - 2rem);
    overflow: auto; }
}
</style>"""
