"""The document a test writes its page as, and the layouts such a page takes."""

# The Layouts that shape `main` (layouts.css), and None for a `main` with none.
PAGE_LAYOUTS = ("column", "workspace", None)

# A row of equal cells, as a page's own CSS writes one: a page passes it as `head` and
# gives the row `class="cells"`.
CELLS = """<style>
.cells { display: grid; gap: var(--lf-sp-4);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); }
.cells > * { margin: 0; }
</style>"""


def leaf_page(
    title: str, body: str, *, head: str = "", layout: str | None = "column"
) -> str:
    """A complete page carrying the presentation boundary every fixture shares. `layout`
    names the Layout `main` takes (`workspace` is `<main class="layout-workspace">`): the column,
    the Layout most pages take, unless the test says otherwise, and None for a `main`
    with no Layout at all."""
    if layout not in PAGE_LAYOUTS:
        raise ValueError(f"no page Layout layout-{layout}; one of {PAGE_LAYOUTS}")
    extra_head = f"{head}\n" if head else ""
    main = f'<main class="layout-{layout}">' if layout else "<main>"
    return f"""<!doctype html>
<html lang="en">
<head>
<title>{title}</title>
{extra_head}
</head>
<body>
{main}{body}</main>
</body>
</html>
"""


def __getattr__(name: str):
    """What the tests still running Leaf's Python server import from here
    (`old_server_support`)."""
    import old_server_support

    return getattr(old_server_support, name)
