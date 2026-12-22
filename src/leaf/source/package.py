"""One contributor to a page's layer, read once: Leaf's own browser directory, a package
Leaf ships, one the user installed, a page's copy, or a directory an author works in.

`read_package` is the only walk of a package's directory. Its `Package` holds every file
a layer reads of it, and everything after reads the value: composition, the checks, a
page's copy, an install and the identities a tab compares. So what a check passed is what
Leaf copies, and a server that has read a package answers with it whatever becomes of
the directory. `shared_package` keeps one reading for the process of each package that
nothing writes to where it stands."""

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from functools import cached_property, lru_cache
from pathlib import Path
from types import MappingProxyType

from leaf.base.page_memory import once
from leaf.base.refusals import Refused
from leaf.base.schema import (
    INSTRUCTIONS_DIR,
    INSTRUCTIONS_FILE,
    PACKAGE_DIRS,
    PACKAGE_FILES,
)


@dataclass(frozen=True, eq=False)
class Package:
    """A package's files, by their path in it. `root` is where they stand, or for a
    candidate would, which a refusal names; nothing here reads it."""

    root: Path
    files: Mapping[str, bytes]
    # What stands there in a shape the package contract refuses, each as a refusal says it.
    faults: tuple[str, ...] = ()

    @property
    def name(self) -> str:
        return self.root.name

    def under(self, directory: str) -> dict[str, bytes]:
        """The files in one of its directories, at any depth."""
        return {
            path: data
            for path, data in self.files.items()
            if path.startswith(f"{directory}/")
        }

    @cached_property
    def browser_files(self) -> dict[str, bytes]:
        """What a page's browser receives of it: every file but its instructions."""
        instructions = self.under(INSTRUCTIONS_DIR)
        return {
            path: data for path, data in self.files.items() if path not in instructions
        }

    def sound(self) -> "Package":
        """This package, refused where its directory held anything misshapen. A reader
        that composes none of it, such as a server reading each package Leaf ships,
        takes it as it is."""
        if self.faults:
            raise Refused(self.faults[0])
        return self

    def with_files(self, files: Mapping[str, bytes]) -> "Package":
        """This package as it would stand with `files` written into it."""
        merged = MappingProxyType({**self.files, **files})
        return Package(self.root, merged, self.faults)

    def text(self, path: str) -> str:
        try:
            return self.files[path].decode("utf-8")
        except UnicodeDecodeError as error:
            raise Refused(f"{self.root / path} must be UTF-8") from error

    def sheet(self, path: str, importers: tuple[str, ...] = ()) -> str:
        """One sheet as a page receives it: validated, its EOF recovery completed, its
        comments dropped, and each `@import` replaced by the sheet it names.

        A sheet's sources are what an author edits, so a sheet split into files needs no
        build and can never be served older than its parts. An import names a file of
        the package, relative to the importing sheet, optionally with `layer(name)`; its
        rules stand where the import stood, so a relative `url()` in them resolves
        against the page's copy of the importing sheet. The page then receives complete
        sheets and asks for no import, which an adopted sheet couldn't make anyway. A
        dependency's sheet, which an install has no `node_modules` to read, is bundled
        into a file beside its importer (`build/styles.mjs`). `importers` is the chain of
        sheets importing it."""
        opened = (*importers, path)
        source = self.root / path
        parts = []
        for part in _sheet_parts(self.text(path), source):
            if isinstance(part, str):
                parts.append(part)
                continue
            name, layer = _import(part, source)
            target = _beside(path, name, self.root)
            if target not in self.files:
                raise Refused(
                    f"{source} imports {name!r}, which is no file in {self.root}"
                )
            if target in opened:
                cycle = [*opened[opened.index(target) :], target]
                raise Refused(
                    "stylesheets import each other: "
                    + " -> ".join(str(self.root / each) for each in cycle)
                )
            sheet = self.sheet(target, opened)
            parts.append(f"@layer {layer} {{\n{sheet}}}\n" if layer else sheet)
        serialized = "".join(parts).translate(_CSS_SURROGATES)
        return serialized if serialized.endswith("\n") else serialized + "\n"

    def sheets(self, *entries: str) -> set[str]:
        """Each sheet of `entries` it holds, and every sheet those import."""
        found: set[str] = set()
        pending = [path for path in entries if path in self.files]
        while pending:
            path = pending.pop()
            if path not in found:
                found.add(path)
                pending += [
                    target
                    for target in _imports(self.files[path], path, self.root)
                    if target in self.files
                ]
        return found

    @property
    def paths(self) -> list[Path]:
        """Where everything it holds really stands, each symlink resolved: its root, its
        directories and its files. Whether two packages share a file, and which files a
        live preview watches, are facts of the disk the value was read from."""
        return [
            path.resolve()
            for path in (
                self.root,
                *(self.root / name for name in PACKAGE_DIRS),
                *(self.root / name for name in self.files),
            )
        ]

    def write(self, directory: Path) -> None:
        """Write its files into `directory`, which composes as this value does."""
        for path, data in self.files.items():
            target = directory / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)


def read_package(
    root: Path,
    names: tuple[str, ...] = PACKAGE_FILES,
    directories: tuple[str, ...] = PACKAGE_DIRS,
) -> Package:
    """Read what a layer takes of the package at `root`: each file of `names`, every
    file in `directories`, and every sheet one of its sheets imports, wherever in the
    package that stands. It is empty where nothing stands at `root`. An import that
    names no file of the package is left out, since composing reports it
    (`Package.sheet`), and so is anything in the wrong shape, which `Package.sound`
    refuses.

    A TypeScript module is a maintainer's source for the JavaScript the build compiles
    beside it (`build/typescript.mjs`), so no layer reads it."""
    files: dict[str, bytes] = {}
    faults: list[str] = []
    if _stands(root) and not root.is_dir():
        faults.append(f"{root} must be a directory")
        names = directories = ()
    for name in names:
        path = root / name
        if path.is_file():
            files[name] = path.read_bytes()
        elif _stands(path):
            faults.append(f"{path} must be a file")
    for name in directories:
        directory = root / name
        if _stands(directory) and not directory.is_dir():
            faults.append(f"{directory} must be a directory")
            continue
        flat = name == INSTRUCTIONS_DIR
        for path in sorted(directory.glob("*" if flat else "**/*")):
            if not path.is_file():
                if flat:
                    faults.append(f"{path} must be a file")
                elif path.is_symlink() or not path.is_dir():
                    faults.append(f"{path} must be a file or real directory")
                continue
            if flat and not INSTRUCTIONS_FILE.fullmatch(path.name):
                faults.append(f"{path} must be named <audience>.md")
            if path.suffix != ".ts":
                files[path.relative_to(root).as_posix()] = path.read_bytes()
    pending = [path for path in files if path.endswith(".css")]
    followed = set()
    within = root.resolve()
    while pending:
        sheet = pending.pop()
        if sheet in followed:
            continue
        followed.add(sheet)
        for target in _imports(files[sheet], sheet, root):
            if target not in files:
                path = (root / target).resolve()
                if not path.is_relative_to(within) or not path.is_file():
                    continue
                files[target] = path.read_bytes()
            pending.append(target)
    return Package(root, MappingProxyType(files), tuple(faults))


_shared: dict = {}


def shared_package(
    root: Path,
    names: tuple[str, ...] = PACKAGE_FILES,
    directories: tuple[str, ...] = PACKAGE_DIRS,
) -> Package:
    """The one reading this process takes of a package that nothing writes to where it
    stands: Leaf's own, one Leaf ships, or an installed snapshot."""
    return once(
        _shared,
        (root, names, directories),
        lambda: read_package(root, names, directories),
    )


def forget_packages() -> None:
    """Drop what `shared_package` keeps."""
    _shared.clear()


def _stands(path: Path) -> bool:
    """Whether anything stands at `path`, a dangling symlink included."""
    return path.exists() or path.is_symlink()


# tinycss2 currently decodes surrogate escapes to lone surrogates. CSS requires
# U+FFFD instead; keep its serialization valid UTF-8 until its tokenizer is fixed.
_CSS_SURROGATES = dict.fromkeys(range(0xD800, 0xE000), 0xFFFD)

# An `@import` and the file it names, once comments are gone. This finds what to read, and
# `_import` decides what a sheet may ask for, so one spelled past this pattern, with an
# escape, is refused as composition misses its file. Parsing here would load a CSS parser
# into every hook.
_COMMENT = re.compile(r"/\*.*?(?:\*/|\Z)", re.DOTALL)
_IMPORTS = re.compile(
    r"""@import\s*(?:url\(\s*)?(?:"([^"\n]+)"|'([^'\n]+)'|(?<=\()\s*([^"')\s]+))""",
    re.IGNORECASE,
)


def _imports(css: bytes, path: str, root: Path) -> list[str]:
    """The path in the package each `@import` of the sheet at `path` names."""
    rules = _COMMENT.sub("", css.decode("utf-8", errors="replace"))
    return [_beside(path, "".join(named), root) for named in _IMPORTS.findall(rules)]


@lru_cache(maxsize=512)
def _sheet_parts(css: str, source: Path) -> tuple:
    """The sheet's import rules interleaved with normalized CSS. `source` names it in a
    refusal."""
    import tinycss2

    from leaf.source.styles import css_stylesheet, css_syntax_errors

    if errors := css_syntax_errors(css, str(source)):
        raise Refused(str(errors[0]))
    return tuple(
        node
        if node.type == "at-rule" and node.lower_at_keyword == "import"
        else tinycss2.serialize([node])
        for node in css_stylesheet(css)
    )


def _import(rule, source: Path) -> tuple[str, str | None]:
    """The relative path one `@import` in `source` names, and the cascade layer it asks
    for."""
    import tinycss2

    target, *conditions = [t for t in rule.prelude if t.type != "whitespace"] or [None]
    if target is not None and target.type == "function" and target.lower_name == "url":
        target = next((t for t in target.arguments if t.type == "string"), None)
    layer = None
    if conditions and getattr(conditions[0], "lower_name", None) == "layer":
        layer = tinycss2.serialize(conditions[0].arguments).strip() or None
    unplaced = conditions[1:] if layer else conditions
    if target is None or target.type not in ("string", "url") or unplaced:
        raise Refused(
            f"{source}: `@import {tinycss2.serialize(rule.prelude).strip()}` takes a "
            "file's relative path and at most `layer(name)`; wrap the imported rules in "
            "@media or @supports inside that file"
        )
    return target.value, layer


def _beside(path: str, name: str, root: Path) -> str:
    """The path in the package at `root` that `name` is, relative to the file at `path`."""
    named = os.path.join(root, os.path.dirname(path), name)
    return Path(os.path.relpath(named, root)).as_posix()
