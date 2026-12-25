"""leaf.page's container: the website's server (`server`), which `python -m
leaf_website` runs, and the page store that keeps each session's pages outside the
container (`storage`). The package holds only what its modules share, so the site
build can read these paths without loading the server."""

# The page manifest a site build writes (`leaf-dev site build`), relative to the site
# root.
SITE_MANIFEST = "_leaf/site.json"

# The package a site build adds to each page it publishes, relative to the checkout. It
# restates Leaf's clauses for what a visitor sends where `hosted-agent.md` answers
# differently, since the hosted model follows a clause over its instructions, and styles
# the site's routes above an example.
HOSTED_PACKAGE = "worker/leaf_website/hosted-agent"
