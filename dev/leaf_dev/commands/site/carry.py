"""Add the live release's files to a built site just before it is deployed.

    uv run leaf-dev site carry

An upload reaches Cloudflare's edges over some seconds, during which one browser's
requests land on either version. A version that also holds the release it replaces can
answer whichever of the two a request is for, and goes on answering as the old one until
every edge should be running it (`settling` in `worker/src/index.ts`).

`publish-site` saves each release's asset tree as an artifact before deploying it. This
asks leaf.page which release it answers as, so what is live decides what is carried
whether or not an earlier run finished, and takes the tree from the run that saved it.
"""

import json
import os
import shutil
import subprocess
import tempfile
import urllib.request
import zipfile
from collections.abc import Callable, Iterable
from pathlib import Path

import click

from leaf_dev.website import SITE, asset_site
from leaf_website import SITE_MANIFEST
from leaf_website.server import SITE_ORIGIN

# The most files Cloudflare takes in one Worker version on its Workers Paid plan.
MAX_FILES = 100_000
PUBLISH_SITE = ".github/workflows/publish-site.yaml"


def live_release() -> str:
    request = urllib.request.Request(
        f"{SITE_ORIGIN}/", method="HEAD", headers={"User-Agent": "leaf-dev"}
    )
    with urllib.request.urlopen(request) as answer:
        return answer.headers["Leaf-Release"]


def saved_tree(
    release: str, runs: Iterable[dict], artifacts: Callable[[int], list[dict]]
) -> int | None:
    """The artifact holding `release`'s files. Any pull request's run can save an
    artifact of any name in this repository, and what this returns is served from
    leaf.page, so only the runs that deploy it are asked for theirs. A push of a tag
    named `main` would read as one of them; the repository's "Tag operations" ruleset
    lets only administrators make one."""
    for run in runs:
        if (
            run["path"] == PUBLISH_SITE
            and run["event"] in {"push", "workflow_dispatch"}
            and run["head_branch"] == "main"
            and run["head_repository"]["id"] == run["repository"]["id"]
        ):
            for artifact in artifacts(run["id"]):
                if artifact["name"] == f"site-assets-{release}":
                    return artifact["id"]
    return None


def download(release: str, tree: Path) -> bool:
    """Unpack `release`'s asset tree into `tree`, if `publish-site` saved it."""
    actions = f"repos/{os.environ['GITHUB_REPOSITORY']}/actions"

    def github(path: str) -> bytes:
        return subprocess.run(
            ["gh", "api", f"{actions}/{path}"], check=True, stdout=subprocess.PIPE
        ).stdout

    workflow = Path(PUBLISH_SITE).name
    found = saved_tree(
        release,
        json.loads(github(f"workflows/{workflow}/runs?branch=main&per_page=100"))[
            "workflow_runs"
        ],
        lambda run: json.loads(github(f"runs/{run}/artifacts"))["artifacts"],
    )
    if found is None:
        return False
    archive = tree.with_name("artifact.zip")
    archive.write_bytes(github(f"artifacts/{found}/zip"))
    with zipfile.ZipFile(archive) as files:
        [packed] = files.namelist()
        files.extract(packed, tree.parent)
    tree.mkdir()
    subprocess.run(
        ["tar", "--zstd", "-xf", str(tree.with_name(packed)), "-C", str(tree)],
        check=True,
    )
    return True


def file_count(tree: Path) -> int:
    return sum(1 for path in tree.rglob("*") if path.is_file())


def carry_release(assets: Path, live: Path) -> str:
    """Move the `live` release's asset tree into `assets`, name it in the manifest the
    Worker reads, and return it. Where the two exceed Cloudflare's limit this refuses,
    leaving `assets` to deploy alone."""
    if (count := file_count(assets) + file_count(live)) > MAX_FILES:
        raise click.ClickException(
            f"the two releases hold {count:,} files, and Cloudflare takes {MAX_FILES:,}"
        )
    release = json.loads((live / SITE_MANIFEST).read_text(encoding="utf-8"))["release"]
    carried = f"/_leaf/releases/{release}"
    shutil.move(live, assets / carried.lstrip("/"))
    manifest = assets / SITE_MANIFEST
    site = json.loads(manifest.read_text(encoding="utf-8"))
    manifest.write_text(json.dumps({**site, "carried": carried}), encoding="utf-8")
    return release


@click.command()
@click.option(
    "--tree",
    type=click.Path(path_type=Path, exists=True, file_okay=False),
    help="The live release's asset tree, where this machine has it "
    "(default: the one its publish-site run saved).",
)
def carry(tree: Path | None) -> None:
    """Add the live release's files to the built site."""
    assets = asset_site(SITE)
    with tempfile.TemporaryDirectory(prefix="live-", dir=assets.parent) as scratch:
        if tree is None:
            tree = Path(scratch) / "tree"
            release = live_release()
            if not download(release, tree):
                raise click.ClickException(f"no publish-site run saved {release}")
        click.echo(f"✓ Carrying release {carry_release(assets, tree)}")
