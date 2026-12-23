"""The browser runtime joined into fewer files as a server starts.

A browser asks a plain HTTP address for six files at a time, so on a phone away from home
most of a page's first wait is for the runtime's few hundred source modules. esbuild,
which Leaf installs as a wheel, joins them in about a third of a second. Each module that
something outside the runtime imports keeps its address, and each joined file's source map
leads the browser's developer tools back to the modules in it.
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
# What a page's document, `page check` and `leaf-dev` import by address, and what draws a
# page's annotations, whose address a page that can't fetch it names
# (`build/runtime-bundle.mjs`, `runtimeEntries`).
SERVED = frozenset(
    {
        "/leaf.js",
        "/runtime/annotations/annotation-overlay/index.js",
        "/runtime/annotations/annotation-overlay/check-api.js",
        "/runtime/check-api.js",
        "/runtime/transport/server-client.js",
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
        reference[0]
        for path, data in kernel_layer.under("widgets").items()
        if path.endswith(".js")
        for _, _, specifier in javascript_imports(data)
        if (reference := dependency_reference(specifier, f"/{path}", module=True))
    }
    entries = SERVED | {
        path for path in imported.union(PUBLIC_MODULES) if path.startswith("/runtime/")
    }
    try:
        with TemporaryDirectory(prefix="leaf-runtime-") as directory:
            # Joined through a link beside the output, so neither the files nor their
            # source maps say where Leaf is installed.
            (Path(directory) / "browser").symlink_to(root)
            # esbuild reads the nearest package.json and tsconfig.json above a module,
            # which in a shared temporary directory may be anybody's.
            (Path(directory) / "package.json").write_text("{}")
            built = run(
                [
                    ESBUILD,
                    *(f"./browser{entry}" for entry in sorted(entries)),
                    "--preserve-symlinks",
                    "--tsconfig-raw={}",
                    "--bundle",
                    "--splitting",
                    "--format=esm",
                    "--sourcemap",
                    "--external:/vendor/*",
                    "--outbase=browser",
                    "--outdir=joined",
                    "--chunk-names=runtime/[name]-[hash]",
                    "--metafile=meta.json",
                ],
                cwd=directory,
                stdin=DEVNULL,
                capture_output=True,
            )
            if built.returncode:
                return None
            inputs = json.loads((Path(directory) / "meta.json").read_text())["inputs"]
            return (
                read_package(
                    Path(directory) / "joined",
                    (RUNTIME_ENTRY, f"{RUNTIME_ENTRY}.map"),
                    ("runtime",),
                ),
                frozenset(path.removeprefix("browser") for path in inputs),
            )
    except OSError:
        return None
