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

    def with_files(self, files: Mapping[str, bytes]) -> "Package":
        """This package as it would stand with `files` written into it."""
        return Package(self.root, MappingProxyType({**self.files, **files}))

    def text(self, path: str) -> str:
        try:
            return self.files[path].decode("utf-8")
        except UnicodeDecodeError as error:
            raise Refused(f"{self.root / path} must be UTF-8") from error

    def sheet(self, path: str) -> str:
        """One sheet as a page receives it: validated, its EOF recovery completed, its
        comments dropped, and each `@import` replaced by the sheet it names.

        A sheet's sources are what an author edits, so a sheet split into files needs no
        build and can never be served older than its parts. An import names a file of
        the package, relative to the importing sheet, optionally with `layer(name)`; its
        rules stand where the import stood, so a relative `url()` in them resolves
        against the page's copy of the importing sheet. The page then receives complete
        sheets and asks for no import, which an adopted sheet couldn't make anyway. A
        dependency's sheet, which an install has no `node_modules` to read, is bundled
        into a file beside its importer (`build/styles.mjs`)."""
        return self._sheet(path, ())

    def _sheet(self, path: str, importers: tuple[str, ...]) -> str:
        opened = (*importers, path)
        parts = []
        for part in _sheet_parts(self.text(path), self.root / path):
            if isinstance(part, str):
                parts.append(part)
                continue
            target, layer = _imported(part, path, self.root)
            if target not in self.files:
                raise Refused(
                    f"{self.root / path} imports {_import_target(part).value!r}, which "
                    f"is no file in {self.root}"
                )
            if target in opened:
                cycle = [*opened[opened.index(target) :], target]
                raise Refused(
                    "stylesheets import each other: "
                    + " -> ".join(str(self.root / each) for each in cycle)
                )
            sheet = self._sheet(target, opened)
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
    package that stands. It is empty where nothing stands at `root`, and refused where
    something stands in the wrong shape. An import composition would refuse is left
    out, since composing reports it (`Package.sheet`).

    A TypeScript module is a maintainer's source for the JavaScript the build compiles
    beside it (`build/typescript.mjs`), so no layer reads it."""
    files: dict[str, bytes] = {}
    if not _stands(root):
        return Package(root, MappingProxyType(files))
    if not root.is_dir():
        raise Refused(f"{root} must be a directory")
    for name in names:
        path = root / name
        if _stands(path):
            if not path.is_file():
                raise Refused(f"{path} must be a file")
            files[name] = path.read_bytes()
    for name in directories:
        directory = root / name
        if not _stands(directory):
            continue
        if not directory.is_dir():
            raise Refused(f"{directory} must be a directory")
        for path in sorted(directory.rglob("*")):
            relative = path.relative_to(root).as_posix()
            if name == INSTRUCTIONS_DIR:
                if not path.is_file():
                    raise Refused(f"{path} must be a file")
                if not INSTRUCTIONS_FILE.fullmatch(path.name):
                    raise Refused(f"{path} must be named <audience>.md")
            elif path.is_dir() and not path.is_symlink():
                continue
            elif not path.is_file():
                raise Refused(f"{path} must be a file or real directory")
            if path.suffix != ".ts":
                files[relative] = path.read_bytes()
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
    return Package(root, MappingProxyType(files))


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

# Every spelling CSS gives the keyword, escapes included. Most sheets import nothing, and
# parsing each to learn that would cost every hook more than the rest of its reading.
_MAY_IMPORT = re.compile(rb"@(?:import|[\w-]*\\)", re.IGNORECASE)


def _imports(css: bytes, path: str, root: Path) -> list[str]:
    """The path in the package each `@import` of the sheet at `path` names, leaving out
    one composition refuses."""
    if _MAY_IMPORT.search(css) is None:
        return []
    from leaf.source.styles import css_stylesheet

    found = []
    try:
        rules = css_stylesheet(css.decode("utf-8"))
    except UnicodeDecodeError:
        return []
    for rule in filter(_is_import, rules):
        try:
            found.append(_imported(rule, path, root)[0])
        except Refused:
            continue
    return found


@lru_cache(maxsize=512)
def _sheet_parts(css: str, source: Path) -> tuple:
    """The sheet's import rules interleaved with normalized CSS. `source` names it in a
    refusal."""
    import tinycss2

    from leaf.source.styles import css_stylesheet, css_syntax_errors

    if errors := css_syntax_errors(css, str(source)):
        raise Refused(str(errors[0]))
    return tuple(
        node if _is_import(node) else tinycss2.serialize([node])
        for node in css_stylesheet(css)
    )


def _is_import(node) -> bool:
    return node.type == "at-rule" and node.lower_at_keyword == "import"


def _import_target(rule):
    """The token naming the file one `@import` takes, or None."""
    target = next((t for t in rule.prelude if t.type != "whitespace"), None)
    if target is not None and target.type == "function" and target.lower_name == "url":
        return next((t for t in target.arguments if t.type == "string"), None)
    return target


def _imported(rule, path: str, root: Path) -> tuple[str, str | None]:
    """The path in the package one `@import` in the sheet at `path` names, and the
    cascade layer it asks for."""
    import tinycss2

    target = _import_target(rule)
    _, *conditions = [t for t in rule.prelude if t.type != "whitespace"] or [None]
    layer = None
    if conditions and getattr(conditions[0], "lower_name", None) == "layer":
        layer = tinycss2.serialize(conditions[0].arguments).strip() or None
    unplaced = conditions[1:] if layer else conditions
    if target is None or target.type not in ("string", "url") or unplaced:
        raise Refused(
            f"{root / path}: `@import {tinycss2.serialize(rule.prelude).strip()}` takes a "
            "file's relative path and at most `layer(name)`; wrap the imported rules in "
            "@media or @supports inside that file"
        )
    named = os.path.join(root, os.path.dirname(path), target.value)
    return Path(os.path.relpath(named, root)).as_posix(), layer
