"""Package authoring commands and filesystem safety gates."""

import os
import re
import secrets
import shutil
import sys
import tempfile
from functools import lru_cache
from pathlib import Path

from leaf.base.files import replace_files
from leaf.base.findings import Finding, Rejected
from leaf.base.locations import (
    first_overlap,
    located,
    location_is_within,
    path_location,
    path_lock,
    paths_same,
)
from leaf.base.machine import package_store
from leaf.base.refusals import Refused
from leaf.base.schema import (
    ASSETS,
    BUNDLED_PACKAGES,
    DEFAULT_PACKAGE,
    HTML_NAME,
    INSTRUCTIONS_DIR,
    PACKAGE_DIRS,
    PACKAGE_FILES,
    PAGE_OWNED_DIRS,
    PAGE_OWNED_FILES,
    SCRIPTS_DIR,
    WIDGET_NAME,
    WIDGET_NAME_RULE,
)
from leaf.base.state import fsync_parents, json_bytes, launcher
from leaf.log.event_log import initialized
from leaf.source.layer import (
    LayerComposition,
    compose_layer,
    layer_inputs,
    named_package,
    package_layer,
    selectable_packages,
)
from leaf.source.package import Package, read_package
from leaf.source.package_lint import lint_package
from leaf.source.registry.contract import (
    package_declarations,
    read_registry_declarations,
)
from leaf.source.styles import set_properties, unguarded_reads


def package_write_lock(*packages: Path):
    """Serialize mutations only where their package contracts share destinations.

    Registry read/modify/write and shared member directories stay together. An
    install holds its source and destination in the same ordered lock set
    (`locations.path_lock`), so source init finishes before copying and destination
    init cannot race publication. Symlinked contract members use their resolved
    destinations. Independent packages never hold an exclusive lock in common.
    """
    return path_lock(
        *(
            package / name
            for package in packages
            for name in (*PACKAGE_FILES, *PACKAGE_DIRS, SCRIPTS_DIR)
        )
    )


def create_package_files(package: Path, files: list[tuple[Path, bytes]]) -> list:
    """Create new members with no-clobber semantics, returning rollback identities."""
    created = []
    try:
        for path, contents in files:
            try:
                descriptor = os.open(
                    path,
                    os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0),
                    0o666,
                )
            except FileExistsError:
                raise Refused(
                    f"package member {path.relative_to(package)} was created "
                    "while package init was running; nothing was replaced"
                ) from None
            with os.fdopen(descriptor, "wb") as stream:
                identity = os.fstat(stream.fileno())
                stream.write(contents)
                stream.flush()
                os.fsync(stream.fileno())
            created.append((path, identity.st_dev, identity.st_ino))
        fsync_parents(path for path, _contents in files)
        return created
    except BaseException:
        rollback_package_files(created)
        raise


def rollback_package_files(created: list) -> None:
    """Remove only members that are still the exact files this transaction created."""
    for path, device, inode in reversed(created):
        try:
            current = path.stat(follow_symlinks=False)
            if (current.st_dev, current.st_ino) == (device, inode):
                path.unlink()
        except FileNotFoundError:
            pass


# The starter `package init --widget` writes is one working widget, a yes-or-no choice,
# in the three parts a widget with behavior has: its declaration, its module and its
# styles. It holds the widget's one round trip with Leaf and nothing else: Leaf
# sets `state`, the component's view draws it, and a press records an action. An
# author reads all of it and changes it into the widget they need, so each key of the
# declaration is one this widget uses, and `package check --render` finds nothing to
# advise in it. It is an Effect UI component that `defineWidget` defines, the one way
# a widget that draws is written (extending-leaf.md).


def starter_element_declaration(tag: str) -> dict:
    """The starter's declaration: a `choose` verb recorded as the `choice` attribute,
    on an element that holds no authored content."""
    return {
        "description": "A yes-or-no choice the user makes with a press.",
        "attributes": {
            "properties": {"choice": {"enum": ["yes", "no"]}},
            "required": ["id"],
        },
        "content": "empty",
        "verbs": {"choose": {"record": {"attr": "choice"}}},
        "example": f'<{tag} id="{tag.removeprefix("lf-")}"></{tag}>',
    }


def starter_widget_module(tag: str) -> bytes:
    """The starter's module: the component's view draws the widget's own element with a
    button for each value from `state`, and a press records the value with
    `RecordAction`."""
    return f"""\
import {{ Command, Html, Schema, UiSchema }} from "/vendor/effect-ui.js";
import {{
  defineWidget,
  drawRoot,
  RecordAction,
  widgetProps,
}} from "/runtime/effect-widget.js";
import {{ pressAttributes }} from "/runtime/lib/controls.js";

// A widget's module: references/extending-leaf.md in the Leaf skill.
const Message = UiSchema.TaggedEnum({{ Pressed: {{ value: Schema.String }} }});

const Choice = Html.component({{
  name: "Choice",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({{}}),
  message: Message,
}}).make({{
  init: () => ({{}}),
  update: {{
    Pressed: ($, {{ value }}) =>
      $.run(
        RecordAction.make({{ verb: "choose", detail: {{ value }} }}).pipe(Command.asNoop),
      ),
  }},
  view: (h) => {{
    const choose = h.props.state?.choose;
    const button = (value, label) =>
      h.button
        .attrs(pressAttributes("answer"))
        .attr("aria-pressed", String(choose?.value === value))
        .attr("aria-disabled", String(!choose?.available))
        .on("click", Message.Pressed({{ value }}))
        .children(label);
    return drawRoot(h, (root) =>
      root.children(button("yes", "Yes"), button("no", "No")),
    );
  }},
}});

export default defineWidget("{tag}", Choice);
""".encode()


def starter_widget_styles(tag: str) -> bytes:
    """The starter's styles: the buttons in a row, with room between them."""
    return f"""\
{tag} {{
  display: flex;
  flex-wrap: wrap;
  gap: var(--lf-sp-2);
}}
""".encode()


def refuse_package_overlap(targets: list[Path], protected: list[Path]) -> None:
    """Refuse package paths that would write over another package."""
    if overlap := first_overlap(located(targets), located(protected)):
        target, source = overlap
        target = target.resolve()
        raise Refused(
            f"package target {target} overlaps another package {source}; "
            "package scopes must be separate"
        )


def initialized_page_owning(path: Path):
    """The initialized page that owns path, if there is one."""
    resolved = path.resolve()
    at = path_location(resolved)
    for root in (resolved, *resolved.parents):
        # Disposable runtime state cannot identify the page whose owned paths this
        # gate protects.
        if not initialized(root):
            continue
        if (
            at == path_location(root)
            or any(at == path_location(root / name) for name in PAGE_OWNED_FILES)
            or any(
                location_is_within(at, path_location(root / name))
                for name in PAGE_OWNED_DIRS
            )
        ):
            return root
    return None


def package_page_overlap(paths: list):
    for path in paths:
        resolved = path.resolve()
        if page := initialized_page_owning(resolved):
            return resolved, page
    return None


# PEP 723's reference reading of an inline metadata block.
INLINE_METADATA = re.compile(
    r"(?m)^# /// (?P<type>[a-zA-Z0-9-]+)$\s(?P<content>(^#(| .*)$\s)+)^# ///$"
)


def check_package_scripts(package: Path) -> None:
    """Refuse a script `package run` could not run apart from the caller's project.

    `uv run --script` builds an environment of its own only for a file that
    carries an inline `script` metadata block (PEP 723); a file without one runs in
    whatever project or virtual environment the caller's directory reaches, so a
    producer would depend on where the agent ran it. `--no-project` does not
    close that, since uv still finds the caller's `.venv` for a file with no block,
    so the block is the one guarantee: required here, where `package check` reports
    it and `package install` refuses it, and for bundled packages by the suite. What
    the block declares is uv's to read: a malformed block fails `package run` with
    uv's own error. A subdirectory of `scripts/` holds helpers and is not run.
    """
    scripts = package / SCRIPTS_DIR
    if not (scripts.exists() or scripts.is_symlink()):
        return
    if not scripts.is_dir():
        raise Refused(f"{scripts} must be a directory")
    for path in sorted(scripts.glob("*.py")):
        if not path.is_file():
            raise Refused(f"{path} must be a file")
        if not any(
            match["type"] == "script"
            for match in INLINE_METADATA.finditer(path.read_text(encoding="utf-8"))
        ):
            raise Refused(
                f"{path} needs an inline `# /// script` metadata block (PEP 723) "
                "declaring its dependencies, so `leaf package run` runs it in an "
                "environment of its own"
            )


def check_package(package: Package) -> LayerComposition:
    """Validate one package through the same composition gate as a page, and refuse one
    that stands in a page or shares a path with the kernel or the bundled default."""
    check_package_scripts(package.root)
    paths = package.paths
    if overlap := package_page_overlap(paths):
        target, page = overlap
        raise Refused(
            f"package path {target} is owned by initialized page {page}; "
            "packages must stay separate from page-owned paths, "
            "then run `page init` again"
        )
    refuse_package_overlap(
        paths,
        [
            path
            for other in layer_inputs()
            if not paths_same(other.root, package.root)
            for path in other.paths
        ],
    )
    return compose_layer(package_layer(package))


def existing_package(path: Path) -> Package:
    """The package an author names, which must stand there."""
    root = path.expanduser().resolve()
    if not root.is_dir():
        raise Refused(f"{root} is not a package directory")
    return read_package(root)


@lru_cache(maxsize=1)
def _runtime_properties() -> tuple[frozenset[str], tuple[str, ...]]:
    """The custom properties this install's browser runtime and server set by name,
    which no layer composes: the runtime's modules and sheets, and what a delivery
    writes (`styles.set_properties`)."""
    sources = (ASSETS, Path(__file__).parents[1])
    return set_properties(
        path.read_text(encoding="utf-8", errors="replace")
        for root in sources
        for path in sorted(root.rglob("*"))
        if path.suffix in {".css", ".js", ".py"} and path.is_file()
    )


def unset_properties(package: Package, composition: LayerComposition) -> list:
    """An `unset-property` advice for each custom property the package's own sheets
    read with no fallback that nothing sets: no sheet or module of Leaf's runtime, of
    the layer a page selecting the package composes, or of the package itself. Such a
    read is usually a token Leaf renamed, and the declaration computes to nothing with
    no error anywhere. It is advice, since a page may set the property itself, as a
    package's instructions can ask it to."""
    names, prefixes = _runtime_properties()
    composed, built = set_properties(
        data.decode("utf-8", errors="replace")
        for path, data in composition.files.items()
        if path.endswith((".css", ".js"))
    )
    names, prefixes = names | composed, (*prefixes, *built)
    found = []
    for path, data in package.files.items():
        if not path.endswith(".css") or "vendor" in Path(path).parts:
            continue
        rows = {}
        for name, row in unguarded_reads(
            data.decode("utf-8", errors="replace"),
            lambda name: name in names or name.startswith(prefixes),
        ):
            rows.setdefault(name, []).append(row)
        found += [
            Finding(
                "unset-property",
                values={
                    "sheet": str(package.root / path),
                    "property": name,
                    "rows": lines,
                },
            )
            for name, lines in sorted(rows.items())
        ]
    return found


def init_starter_widgets(
    package: Package, composition: LayerComposition, widgets: tuple[str, ...]
) -> None:
    """Add each tag's starter widget: its declaration to `registry.json`, its rule to
    the end of `defaults.css`, and its module, which replaces no file the package
    holds. Every tag and the whole candidate are checked before any file changes.
    The registry is written last, so a write that fails leaves no declaration without
    its module, and at most the new rules, which no declaration then names."""
    registry = package_declarations(package)
    styles = [package.files.get("defaults.css", b"").rstrip()]
    modules = {}
    for widget in widgets:
        if re.fullmatch(WIDGET_NAME, widget) is None:
            raise Refused(f"invalid widget tag {widget!r}: {WIDGET_NAME_RULE}")
        module_name = f"{widget}.js"
        if widget in composition.vocabulary.registry:
            raise Refused(f"widget tag <{widget}> already exists in the composed layer")
        if module_name in composition.vocabulary.widgets:
            raise Refused(
                f"widget module widgets/{module_name} already exists in the "
                "composed layer"
            )
        registry[widget] = starter_element_declaration(widget)
        styles.append(starter_widget_styles(widget).rstrip())
        modules[f"widgets/{module_name}"] = starter_widget_module(widget)

    replaces = {
        "defaults.css": b"\n\n".join(filter(None, styles)) + b"\n",
        "registry.json": json_bytes(registry, indent=2),
    }
    compose_layer(package_layer(package.with_files(modules | replaces)))

    root = package.root
    (root / "widgets").mkdir(parents=True, exist_ok=True)
    created = create_package_files(
        root, [(root / path, contents) for path, contents in modules.items()]
    )
    try:
        replace_files(
            [(root / path, contents, True) for path, contents in replaces.items()]
        )
    except BaseException:
        rollback_package_files(created)
        raise


def cmd_package_init(path: Path, widgets: tuple[str, ...] = ()) -> dict:
    root = path.expanduser().resolve()
    with package_write_lock(root):
        package = read_package(root)
        composition = check_package(package)
        if widgets:
            # A tag named twice means it once.
            widgets = tuple(dict.fromkeys(widgets))
            init_starter_widgets(package, composition, widgets)
            return {"package": str(root), "widgets": list(widgets)}

        # A CSS-only widget's rules go in defaults.css, beside the
        # registry that declares the widget; anything else a package holds, the
        # author adds when there is something to put in it.
        files = {
            "registry.json": b"{}\n",
            "defaults.css": b"",
        }
        root.mkdir(parents=True, exist_ok=True)
        create_package_files(
            root,
            [
                (root / name, contents)
                for name, contents in files.items()
                if name not in package.files
            ],
        )
        return {"package": str(root)}


def cmd_package_check(path: Path, render: bool = False) -> dict:
    """Check the package, and with `render` its widgets' worked examples in the
    host's browser, and report one object in `page check`'s shape: `status`, the exit
    status; `findings`, each finding as a record: the findings a refusal carries, such
    as a registry's, any other refusal as one `package` record, or else what its
    declarations advise (`authored_checks.declarations.layer_advice`), the advice
    `unset_properties` gives and the widget quality findings; and `browser`, what the
    browser gate ran in, and the screens it saved, or why none could, null where none
    was asked for or the package check refused."""

    def reported(status, findings=(), browser=None):
        return {
            "status": status,
            "findings": [finding.json() for finding in findings],
            "browser": browser,
        }

    try:
        package = existing_package(path)
        composition = check_package(package)
    except Refused as error:
        found = (
            error.findings
            if isinstance(error, Rejected)
            else [Finding("package", values={"text": str(error)})]
        )
        return reported(1, found)
    from leaf.records.authored_checks.declarations import layer_advice

    advice = [
        *layer_advice([package], composition.vocabulary.registry),
        *unset_properties(package, composition),
        *lint_package(package),
    ]
    if not render:
        return reported(0, advice)
    from leaf.pages.render_check.command import widget_quality

    check = widget_quality(package)
    return reported(check.status, [*advice, *check.findings], check.json())


def cmd_package_install(source: Path) -> dict:
    """Publish a checked immutable snapshot under its source directory's name.

    The lexical name changes atomically after all copied bytes validate. Existing
    readers retain their resolved snapshot; subsequent readers use the replacement.
    Installed packages may replace installed or bundled names on the same terms.
    """
    store = package_store()
    source = source.expanduser().resolve()
    # This destination is a stable synthetic lock coordinate, never the symlink
    # whose target installation replaces. Resolve aliases of the source separately.
    with package_write_lock(source, store / "locks" / source.name):
        package = existing_package(source)
        check_package(package)
        name = package.name
        if re.fullmatch(HTML_NAME, name) is None:
            raise Refused(
                f"package directory {name!r} cannot be selected by name; rename "
                f"it to match {HTML_NAME} before installing it"
            )
        # A failed copy or check creates no selectable name and preserves an earlier
        # installation. Staging is outside the published store.
        with tempfile.TemporaryDirectory(
            dir=store.parent, prefix="leaf-install-"
        ) as temporary:
            staged = Path(temporary) / name
            staged.mkdir()
            package.write(staged)
            if (source / SCRIPTS_DIR).is_dir():
                shutil.copytree(source / SCRIPTS_DIR, staged / SCRIPTS_DIR)
                check_package_scripts(staged)
            names = store / "names"
            snapshot = store / "snapshots" / secrets.token_hex(16)
            names.mkdir(parents=True, exist_ok=True)
            snapshot.mkdir(parents=True)
            published = snapshot / name
            os.rename(staged, published)
            pointer = Path(temporary) / "selection"
            pointer.symlink_to(
                os.path.relpath(published, names), target_is_directory=True
            )
            destination = names / name
            os.replace(pointer, destination)
            fsync_parents([published, destination])
        return {"package": str(published)}


def cmd_package_list() -> dict:
    """List every bundled and installed package (`selectable_packages`), including
    `default` (`always: true`), which every page composes automatically.

    A package is described in its own words, so one installed under a name of its own
    reaches an author as a bundled one does: its `description` is the first paragraph
    of its author instructions, which says when to select it, `entries` lists its
    declared registry keys, and `contracts` lists its `$data.contracts` ids (full
    descriptions and schemas live in `leaf page reference`). `installed` says whether
    the name resolves to the user's package store rather than to one Leaf ships."""
    # Reading Markdown pulls in the page parser, which no other package command needs.
    from leaf.source.passages import markdown_dialect

    packages = []
    for name, root in selectable_packages().items():
        author = root / INSTRUCTIONS_DIR / "author.md"
        text = author.read_text(encoding="utf-8") if author.is_file() else ""
        tokens = markdown_dialect(message=False, html=True).parse(text)
        opening = next(
            (
                tokens[index + 1].content
                for index, token in enumerate(tokens)
                if token.type == "paragraph_open" and token.level == 0
            ),
            "",
        )
        entries = read_registry_declarations(root / "registry.json") or {}
        contracts = entries.get("$data", {}).get("contracts", {})
        packages.append(
            {
                "name": name,
                "installed": not paths_same(root, BUNDLED_PACKAGES / name),
                "always": name == DEFAULT_PACKAGE.name,
                "description": " ".join(opening.split()),
                "entries": [key for key in entries if not key.startswith("$")],
                "contracts": list(contracts),
            }
        )
    return {"packages": packages}


def cmd_package_run(name: str, script: str, arguments: tuple[str, ...]) -> None:
    """Run one of a package's `scripts/` in the environment its header declares.

    The package is found by the lookup `page init --package NAME` resolves
    through, so a producer command in instructions names a package and a script
    rather than a path on this machine, and an installed package's tools run on
    the same terms as a bundled one's. Each script is a Python file whose inline
    metadata (PEP 723) declares its dependencies; `uv run --script` builds that
    environment, apart from Leaf's own, on the uv running Leaf, which names itself in
    `UV` and may stand outside PATH (`bin/leaf`). The run replaces this process, so the
    script owns stdin, stdout, stderr, and the exit status.
    """
    if (
        re.fullmatch(HTML_NAME, name) is None
        or (package := named_package(name)) is None
    ):
        raise Refused(
            f"unknown package {name!r}; `leaf package list` prints the names "
            "this machine can select"
        )
    scripts = package / SCRIPTS_DIR
    available = sorted(path.name for path in scripts.glob("*.py") if path.is_file())
    if script not in available:
        offered = ", ".join(available) or "none"
        raise Refused(
            f"package {name!r} has no script {script!r}; available: {offered}"
        )
    env = {**os.environ, "LEAF_BIN": str(launcher())}
    uv = os.environ.get("UV", "uv")
    command = [uv, "run", "--quiet", "--script", str(scripts / script), *arguments]
    sys.stdout.flush()
    os.execvpe(command[0], command, env)
