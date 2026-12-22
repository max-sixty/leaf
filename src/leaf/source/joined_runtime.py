"""The browser runtime joined into a few files, as a page loads it.

A browser asks for six files at a time, so on a phone away from home most of a page's
first wait is for the runtime's few hundred source modules. esbuild, which Leaf installs
as a wheel, joins them in about a fifth of a second as a server starts. Each module that
something outside the runtime imports keeps its address, and the rest are reached only
through those.
"""

import json
import posixpath
import sysconfig
from pathlib import Path
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from leaf.base.schema import RUNTIME_ENTRY
from leaf.source.package import Package, read_package
from leaf.source.resource_urls import PUBLIC_MODULES, javascript_imports

ESBUILD = Path(sysconfig.get_path("scripts")) / "esbuild"
# What a page's document, `page check` and `leaf-dev` import by address.
SERVED = frozenset(
    {
        "/leaf.js",
        "/runtime/transport/server-client.js",
        "/runtime/records/media.js",
        "/runtime/check-api.js",
        "/runtime/annotations/annotation-overlay/check-api.js",
    }
)


def join_runtime(
    root: Path, layered: tuple[Package, ...]
) -> tuple[Package, frozenset[str]] | None:
    """The runtime under `root` joined, and the modules that its files replace; or None
    where esbuild can't join them, as while one is being edited or on a machine it has no
    build for, and a page then loads them as they are. `layered` is what Leaf's own packages bring, whose modules import
    the runtime's."""
    imported = {
        posixpath.normpath(posixpath.join("/", posixpath.dirname(path), specifier))
        for package in layered
        for path, data in package.files.items()
        if path.endswith(".js") and b"runtime/" in data
        for _, _, specifier in javascript_imports(data, path)
    }
    entries = SERVED | {
        path for path in imported.union(PUBLIC_MODULES) if path.startswith("/runtime/")
    }
    with TemporaryDirectory(prefix="leaf-runtime-") as directory:
        joined = Path(directory)
        try:
            built = run(
                [
                    ESBUILD,
                    *(f".{entry}" for entry in sorted(entries)),
                    "--bundle",
                    "--splitting",
                    "--format=esm",
                    "--target=esnext",
                    "--external:/vendor/*",
                    "--outbase=.",
                    f"--outdir={joined}",
                    "--chunk-names=runtime/joined-[hash]",
                    f"--metafile={joined}/meta.json",
                ],
                cwd=root,
                stdin=DEVNULL,
                capture_output=True,
            )
        except OSError:
            return None
        if built.returncode:
            return None
        replaced = json.loads((joined / "meta.json").read_text())["inputs"]
        return (
            read_package(joined, (RUNTIME_ENTRY,), ("runtime",)),
            frozenset(f"/{path}" for path in replaced),
        )
