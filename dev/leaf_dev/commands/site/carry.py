"""Add the live release's files to a built site just before it is deployed.

    uv run leaf-dev site carry .tmp/live-release

An upload reaches Cloudflare's edges over some seconds, during which one browser's
requests land on either version. A version that also holds the release it replaces can
answer whichever of the two a request is for, and goes on answering as the old one until
every edge should be running it (`settling` in `worker/src/index.ts`).

`publish-site` saves each release's asset tree before deploying it, and passes this
command the tree of the release leaf.page answers as, so what is live decides what is
carried whether or not an earlier upload's run finished.
"""

import json
import shutil
from pathlib import Path

import click

from leaf_dev.website import SITE, asset_site
from leaf_website import SITE_MANIFEST

# The most files Cloudflare takes in one Worker version on its Workers Paid plan.
MAX_FILES = 100_000


def files(tree: Path) -> int:
    return sum(1 for path in tree.rglob("*") if path.is_file())


def carry_release(assets: Path, live: Path) -> str | None:
    """Move the `live` release's asset tree into `assets` and name it in the manifest
    the Worker reads. Returns its release, or None where the two exceed Cloudflare's
    limit, which leaves `assets` to deploy alone."""
    if files(assets) + files(live) > MAX_FILES:
        return None
    release = json.loads((live / SITE_MANIFEST).read_text(encoding="utf-8"))["release"]
    carried = f"/_leaf/releases/{release}"
    shutil.move(live, assets / carried.lstrip("/"))
    manifest = assets / SITE_MANIFEST
    site = json.loads(manifest.read_text(encoding="utf-8"))
    manifest.write_text(json.dumps({**site, "carried": carried}), encoding="utf-8")
    return release


@click.command()
@click.argument("live", type=click.Path(path_type=Path, exists=True, file_okay=False))
def carry(live: Path) -> None:
    """Add the asset tree of the live release to the built site."""
    release = carry_release(asset_site(SITE), live)
    if release is None:
        click.echo(
            f"Not carrying the live release: the two exceed {MAX_FILES:,} files. "
            "Visitors will meet both releases while this one uploads."
        )
    else:
        click.echo(f"✓ Carrying release {release}")
