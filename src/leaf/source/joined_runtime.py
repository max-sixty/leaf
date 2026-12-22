"""The browser runtime joined into a few files, as a page loads it.

A browser asks for six files at a time, so on a phone away from home most of a page's
first wait is for the runtime's few hundred source modules. esbuild, which Leaf installs
as a wheel, joins them in about a fifth of a second as a server starts. Each module that
something outside the runtime imports keeps its address, and the rest are reached only
through those.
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
# What the server's documents, `page check` and the suite import by address.
SERVED = (
    RUNTIME_ENTRY,
    "runtime/transport/server-client.js",
    "runtime/records/media.js",
    "runtime/check-api.js",
    "runtime/annotations/annotation-overlay/check-api.js",
)


def join_runtime(
    modules: Package, layered: tuple[Package, ...]
) -> tuple[Package, frozenset[str]] | None:
    """`modules` joined, and the modules that the joined files replace; or None where
    esbuild can't join them, as while one is being edited, and a page then loads them as
    they are. `layered` is what Leaf's own packages bring, whose modules import the
    runtime's."""
    source = {
        path: data
        for path, data in modules.files.items()
        if path == RUNTIME_ENTRY
        or path.startswith("runtime/")
        and path.endswith((".js", ".json"))
    }
    imported = {
        target[0].removeprefix("/")
        for package in layered
        for path, data in package.files.items()
        if path.endswith(".js") and b"/runtime/" in data
        for _, _, specifier in javascript_imports(data, path)
        if (target := dependency_reference(specifier, f"/{path}", module=True))
    }
    public = {path.removeprefix("/") for path in PUBLIC_MODULES}
    entries = sorted({*SERVED, *((public | imported) & source.keys())})
    with TemporaryDirectory(prefix="leaf-runtime-") as scratch:
        root, joined = Path(scratch, "source"), Path(scratch, "joined")
        for path, data in source.items():
            (root / path).parent.mkdir(parents=True, exist_ok=True)
            (root / path).write_bytes(data)
        try:
            built = run(
                [
                    ESBUILD,
                    *(f"./{entry}" for entry in entries),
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
