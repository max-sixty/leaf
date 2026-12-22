"""The browser runtime joined into fewer files as a server starts.

A browser asks a plain HTTP address for six files at a time, so on a phone away from home
most of a page's first wait is for the runtime's few hundred source modules. esbuild,
which Leaf installs as a wheel, joins them in about a fifth of a second. Each module that
something outside the runtime imports keeps its address.
"""

import json
import sysconfig
from pathlib import Path
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from leaf.base.schema import RUNTIME_ENTRY
from leaf.source.package import Package, read_package
from leaf.source.resource_urls import (
    PUBLIC_MODULES,
    dependency_reference,
    javascript_imports,
)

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
    root: Path, kernel_layer: Package
) -> tuple[Package, frozenset[str]] | None:
    """The runtime under `root` joined, and the modules that its files replace; or None
    where esbuild can't join them, as while one is being edited or on a machine that
    refuses to run it, and a page then loads them as they are. Only `kernel_layer`'s
    widgets import more of the runtime than its public modules."""
    imported = {
        dependency_reference(specifier, f"/{path}", module=True)[0]
        for path, data in kernel_layer.under("widgets").items()
        if path.endswith(".js")
        for _, _, specifier in javascript_imports(data, path)
    }
    entries = SERVED | {
        path for path in imported.union(PUBLIC_MODULES) if path.startswith("/runtime/")
    }
    try:
        with TemporaryDirectory(prefix="leaf-runtime-") as directory:
            joined = Path(directory)
            built = run(
                [
                    ESBUILD,
                    *(f".{entry}" for entry in sorted(entries)),
                    "--bundle",
                    "--splitting",
                    "--format=esm",
                    "--external:/vendor/*",
                    f"--outdir={joined}",
                    "--chunk-names=runtime/joined-[hash]",
                    f"--metafile={joined}/meta.json",
                ],
                cwd=root,
                stdin=DEVNULL,
                capture_output=True,
            )
            if built.returncode:
                return None
            replaced = json.loads((joined / "meta.json").read_text())["inputs"]
            return (
                read_package(joined, (RUNTIME_ENTRY,), ("runtime",)),
                frozenset(f"/{path}" for path in replaced),
            )
    except OSError:
        return None
