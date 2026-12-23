"""Record the README's demo GIF and the site's card (`_demo`).

Both files are published under `demo/` in max-sixty/leaf-assets
(`leaf_dev.leaf_assets`), which moves Leaf's pin and the README's image URLs.

    uv run leaf-dev site demo [--output DIR]

`--output` writes both files into DIR instead of publishing them.
"""

import tempfile
from pathlib import Path

import click

from leaf_dev.commands.site._demo import capture_demo
from leaf_dev.leaf_assets import publish, stage


@click.command("demo")
@click.option(
    "--output",
    type=click.Path(file_okay=False, path_type=Path),
    help="Write the recording into this directory instead of publishing it.",
)
def record_demo(output: Path | None) -> None:
    """Record the demo GIF and the site's card, and publish them."""
    files = capture_demo()
    if output is not None:
        output.mkdir(parents=True, exist_ok=True)
        for name, content in files.items():
            (output / name).write_bytes(content)
        click.echo(f"Recorded {output}")
        return
    with tempfile.TemporaryDirectory(prefix="leaf-assets-") as raw:
        revision = publish(stage({"demo": files}, Path(raw)), "Record the demo")
    click.echo(f"Recorded max-sixty/leaf-assets@{revision}")
