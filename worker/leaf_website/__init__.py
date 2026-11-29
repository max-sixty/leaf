"""leaf.page's container: the website's server (`server`), which `python -m
leaf_website` runs, the page store that keeps each session's pages outside the
container (`storage`), and the page commit provider that every page transaction in the
container calls (`commit`).

Every process imports this package before any module in it, including Codex's tool
hook, which commits a page after every tool call. So the package holds only what its
modules share, and imports nothing."""

# The page manifest a site build writes (`leaf-dev site build`), relative to the site
# root.
SITE_MANIFEST = "_leaf/site.json"
