"""leaf.page's container: the website's server (`server`), which `python -m
leaf_website` runs, and the page store that keeps each session's pages outside the
container (`storage`). The package holds only what its modules share, so the site
build can read the manifest's path without loading the server."""

# The page manifest a site build writes (`leaf-dev site build`), relative to the site
# root.
SITE_MANIFEST = "_leaf/site.json"
