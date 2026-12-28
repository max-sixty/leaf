"""A Leaf page of captures, as `leaf-dev eval report`'s before and after writes one.

Two arms' captures of one case are an `lf-shot` pair, and one arm's an image (`shot`), and
`page` wraps them in a reading column or another layout.
"""

from html import escape


def shot(id: str, alt: str, before: str | None, after: str) -> str:
    """One case's captures: an `lf-shot` pair of the base's and this tree's, or this
    tree's alone as a linked image where no base ran."""
    alt = escape(alt, quote=True)
    if before is None:
        return f'<a href="{after}"><img src="{after}" alt="{alt}"></a>'
    return (
        f'<lf-shot id="{id}" before="{before}" after="{after}" alt="{alt}"></lf-shot>'
    )


def page(
    title: str,
    description: str,
    body: str,
    *,
    head: str = "",
    layout: str = "layout-column",
) -> str:
    """A Leaf page titled `title` whose `main`, in `layout`'s classes, holds `body`,
    with `head`, such as a command's styles, in its head."""
    return f"""<!doctype html>
<html lang="en">
<head>
<title>{escape(title)}</title>
<meta name="description" content="{escape(description, quote=True)}">
{head}
</head>
<body>
<main class="{layout}">
{body}
</main>
</body>
</html>
"""
