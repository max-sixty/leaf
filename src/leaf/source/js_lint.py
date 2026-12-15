"""Canonical JavaScript convention linter shared by `leaf package check` and
repository checks (`leaf-dev lint`).

Parses each module once with `tree-sitter-javascript` (already shipped in `src/leaf/`)
and enforces both the cross-codebase browser/package rules migrated out of ESLint and
the package widget convention checks, so bundled and author packages pass one gate.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import cache

from leaf.base.findings import Finding
from leaf.base.schema import ASSETS
from leaf.source.css_lint import layout_class_re
from leaf.source.resource_urls import javascript_language, javascript_nodes

_SPELLED_KEY_RE = re.compile(r"(?:—|;)\s+(?:g\s+)?[^\s\daAI]\s+[a-z]+s\b")
_VENDOR_IMPORT_RE = re.compile(r"(?:^|/)vendor/[^/]+\.js$")
_WIDTH_MEDIA_RE = re.compile(r"(?:min-|max-)?(?:width|inline-size)\b", re.IGNORECASE)
_RENDERING_GLOBALS = frozenset(
    {"requestAnimationFrame", "cancelAnimationFrame", "ResizeObserver"}
)
_STORAGE_GLOBALS = frozenset({"localStorage", "sessionStorage", "indexedDB"})
_KEY_EVENTS = frozenset({"keydown", "keyup", "keypress"})
_FOCUS_EVENTS = frozenset({"focus", "blur", "focusin", "focusout"})
_BUBBLING_FOCUS_EVENTS = frozenset({"focusin", "focusout"})
_PAGE_TARGETS = {
    "document": "document",
    "document.body": "document",
    "document.documentElement": "document",
    "window": "window",
    "globalThis": "window",
}
_GLOBAL_PREFIX_RE = re.compile(r"^(?:window|globalThis)\.(?=.)")
_SPACE_RE = re.compile(r"\s+")
_FUNCTION_TYPES = frozenset(
    {
        "function_declaration",
        "generator_function_declaration",
        "function_expression",
        "generator_function",
        "arrow_function",
        "method_definition",
    }
)
_OPTIONS_ID_RE = re.compile(r"^opt")

_ACTION_FACES_BLOCK_RE = re.compile(r"const ACTION_FACES\b[^=]*=\s*\{([\s\S]*?)\};")
_ACTION_FACE_ENTRY_RE = re.compile(r"(\w+):\s*\"([^\"]+)\"")
_ACTION_FACE_DOC_RE = re.compile(r"^ {3}- `(\w+)`: ", re.MULTILINE)


@cache
def _action_face_re() -> re.Pattern[str]:
    source = (ASSETS / "runtime/lib/control-faces.js").read_text(encoding="utf-8")
    block = _ACTION_FACES_BLOCK_RE.search(source)
    classes: set[str] = set()
    if block:
        for _, value in _ACTION_FACE_ENTRY_RE.findall(block.group(1)):
            classes.update(value.split())
    pattern = "|".join(re.escape(c) for c in sorted(classes))
    return re.compile(rf"(?<![\w-])({pattern})(?![\w-])")


def _text(node) -> str:
    return node.text.decode("utf-8", errors="replace")


_JS_ESCAPE_RE = re.compile(
    r"\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2}))"
)


def _decode_js_escapes(raw: str) -> str:
    if "\\" not in raw:
        return raw

    def _sub(match: re.Match[str]) -> str:
        codepoint = int(match.group(1) or match.group(2) or match.group(3), 16)
        return chr(codepoint) if codepoint <= 0x10FFFF else match.group(0)

    return _JS_ESCAPE_RE.sub(_sub, raw)


def _string_value(node) -> str | None:
    if node is None:
        return None
    if node.type == "string":
        raw = _text(node)
        return _decode_js_escapes(raw[1:-1]) if len(raw) >= 2 else ""
    if node.type == "template_string":
        # Only decode static templates without interpolations when a single string is needed.
        if any(c.type == "template_substitution" for c in node.named_children):
            return None
        raw = _text(node)
        return _decode_js_escapes(raw[1:-1]) if len(raw) >= 2 else ""
    return None


def _template_text(node) -> str:
    parts = [
        _decode_js_escapes(_text(child))
        for child in node.named_children
        if child.type == "string_fragment"
    ]
    return "".join(parts)


def _call_args(call_node) -> list:
    arguments = call_node.child_by_field_name("arguments")
    if arguments is None:
        return []
    return [c for c in arguments.named_children if c.type != "comment"]


def _member_parts(node) -> tuple[str | None, str | None]:
    """For `obj.prop` or `obj["prop"]`, return `(obj_text_if_ident_else_None, prop_name)`."""
    if node is None:
        return None, None
    if node.type == "member_expression":
        obj = node.child_by_field_name("object")
        prop = node.child_by_field_name("property")
        if prop is None or prop.type != "property_identifier":
            return None, None
        obj_name = _text(obj) if obj is not None and obj.type == "identifier" else None
        return obj_name, _text(prop)
    if node.type == "subscript_expression":
        obj = node.child_by_field_name("object")
        index = node.child_by_field_name("index")
        prop_name = _string_value(index)
        if prop_name is None:
            return None, None
        obj_name = _text(obj) if obj is not None and obj.type == "identifier" else None
        return obj_name, prop_name
    return None, None


def _is_bare_identifier_ref(node) -> bool:
    """True when `node` is an identifier read as a value (not a property name, declaration, or binding)."""
    parent = node.parent
    if parent is None:
        return True
    ptype = parent.type
    if ptype == "member_expression" and parent.child_by_field_name("property") == node:
        return False
    if ptype == "pair" and parent.child_by_field_name("key") == node:
        return False
    if ptype == "variable_declarator" and parent.child_by_field_name("name") == node:
        return False
    if ptype in (
        "function_declaration",
        "generator_function_declaration",
        "function_expression",
        "generator_function",
        "class_declaration",
        "class",
        "method_definition",
        "field_definition",
        "labeled_statement",
        "break_statement",
        "continue_statement",
        "import_specifier",
        "namespace_import",
        "export_specifier",
        "shorthand_property_identifier_pattern",
        "formal_parameters",
        "rest_pattern",
    ):
        if ptype in (
            "function_declaration",
            "generator_function_declaration",
            "class_declaration",
            "class",
            "function_expression",
            "generator_function",
            "method_definition",
            "field_definition",
        ):
            if parent.child_by_field_name("name") == node:
                return False
        else:
            return False
    if ptype == "arrow_function" and parent.child_by_field_name("parameter") == node:
        return False
    if ptype == "assignment_pattern" and parent.child_by_field_name("left") == node:
        return False
    if ptype == "catch_clause" and parent.child_by_field_name("parameter") == node:
        return False
    return True


def _in_function(node) -> bool:
    cur = node.parent
    while cur is not None:
        if cur.type in _FUNCTION_TYPES:
            return True
        cur = cur.parent
    return False


def _is_options_like(node) -> bool:
    if node is None:
        return False
    if node.type in ("object", "spread_element"):
        return True
    if node.type == "identifier" and _OPTIONS_ID_RE.match(_text(node)):
        return True
    return False


def _has_behavior_option(obj_node) -> bool:
    for prop in obj_node.named_children:
        if prop.type == "spread_element":
            return True
        if prop.type == "shorthand_property_identifier" and _text(prop) == "behavior":
            return True
        if prop.type == "pair":
            key = prop.child_by_field_name("key")
            if key is None:
                continue
            if key.type == "property_identifier" and _text(key) == "behavior":
                return True
            if key.type == "string" and _string_value(key) == "behavior":
                return True
    return False


def _is_capture_option(node) -> bool:
    if node is None:
        return False
    if node.type == "true":
        return True
    if node.type == "object":
        for prop in node.named_children:
            if prop.type == "pair":
                key = prop.child_by_field_name("key")
                val = prop.child_by_field_name("value")
                if (
                    key is not None
                    and key.type == "property_identifier"
                    and _text(key) == "capture"
                    and val is not None
                    and val.type == "true"
                ):
                    return True
    return False


def _page_target(node) -> str | None:
    """The page-wide target `node` names, or None: the document, its body or its root
    element, or the window, reached directly or through `window.` or `globalThis.`."""
    if node is None or node.type not in ("identifier", "member_expression"):
        return None
    name = _GLOBAL_PREFIX_RE.sub("", _SPACE_RE.sub("", _text(node)))
    return _PAGE_TARGETS.get(name)


def _page_listener(fn, fn_ident, args, declared_locals) -> str | None:
    """The page-wide target a call listens on, or None: the one it names as its
    receiver or an argument, as `document.addEventListener(type, …)` and
    `Stream.fromEventListener(document, type)` do, or the window a bare
    `addEventListener` stands for."""
    receiver = (
        fn.child_by_field_name("object")
        if fn is not None and fn.type == "member_expression"
        else None
    )
    if target := _page_target(receiver):
        return target
    if fn_ident == "addEventListener" and "addEventListener" not in declared_locals:
        return "window"
    return next((t for arg in args if (t := _page_target(arg))), None)


def _bindings(root) -> tuple[set[str], set[str]]:
    # Resolve shadowed globals and aliases before checking calls or references.
    vendor_reveal_names: set[str] = set()
    declared_locals: set[str] = set()
    for statement in root.named_children:
        vendor = False
        if statement.type == "import_statement":
            source = _string_value(statement.child_by_field_name("source"))
            vendor = bool(source and _VENDOR_IMPORT_RE.search(source))
        for node in javascript_nodes(statement):
            match node.type:
                case (
                    "variable_declarator" | "function_declaration" | "class_declaration"
                ):
                    name = node.child_by_field_name("name")
                case "arrow_function":
                    name = node.child_by_field_name("parameter")
                case "formal_parameters":
                    for param in node.named_children:
                        if param.type == "assignment_pattern":
                            param = param.child_by_field_name("left")
                        if param is not None and param.type == "identifier":
                            declared_locals.add(_text(param))
                    continue
                case "import_specifier":
                    imported = node.child_by_field_name("name")
                    name = node.child_by_field_name("alias") or imported
                    if (
                        vendor
                        and imported is not None
                        and _text(imported) in ("EditorView", "HtmlCommand")
                    ):
                        vendor_reveal_names.add(_text(name))
                case _:
                    continue
            if name is not None and name.type == "identifier":
                declared_locals.add(_text(name))

    return declared_locals, vendor_reveal_names


@dataclass(frozen=True, slots=True)
class JsLintOptions:
    """Which canonical JS rules apply to one module."""

    is_package: bool = False
    is_bound_end_widget: bool = False
    allow_focus: bool = False
    allow_scroll_assign: bool = False
    allow_history: bool = False
    allow_rendering_globals: bool = False
    allow_layout_classes: bool = False
    is_control_faces: bool = False
    only_rules: frozenset[str] | None = None


def lint_js(
    data: bytes, file: str, options: JsLintOptions | None = None
) -> list[Finding]:
    """Run Leaf's canonical JS rules on one module and return all findings."""
    from tree_sitter import Parser

    opts = options or JsLintOptions()
    enabled = opts.only_rules

    def want(code: str) -> bool:
        return enabled is None or code in enabled

    findings: list[Finding] = []

    def add(code: str, line: int, **values) -> None:
        if want(code):
            findings.append(
                Finding(code, values={"file": file, "line": line, **values})
            )

    # 1. Text-level `controls-by-role` check (matches original ESLint rule exactly).
    if want("js-controls-by-role"):
        source_text = data.decode("utf-8", errors="replace")
        if opts.is_control_faces:
            block = _ACTION_FACES_BLOCK_RE.search(source_text)
            roles = (
                [r for r, _ in _ACTION_FACE_ENTRY_RE.findall(block.group(1))]
                if block
                else []
            )
            described = _ACTION_FACE_DOC_RE.findall(source_text)
            if roles != described:
                add("js-controls-by-role", 1, kind="doc-order", name="")
        else:
            face_re = _action_face_re()
            for match in face_re.finditer(source_text):
                line = source_text.count("\n", 0, match.start()) + 1
                add("js-controls-by-role", line, kind="class", name=match.group(1))

    tree = Parser(javascript_language()).parse(data)
    root = tree.root_node

    declared_locals, vendor_reveal_names = _bindings(root)
    layout_re = layout_class_re()
    for node in javascript_nodes(root):
        ntype = node.type
        line = node.start_point[0] + 1

        # --- js-top-level-await ---
        # A module that awaits outside every function, anywhere in a rolldown build,
        # turns off the build's chunk optimization (`mergeCommonChunks`,
        # `avoidRedundantChunkLoads`) for every module in it, since that is how rolldown
        # keeps a waiting module's execution order, and the build says nothing. When
        # `leaf.js` awaited at its top level, every page loaded eleven more kernel chunks
        # before it presented.
        if want("js-top-level-await"):
            if ntype == "await_expression" and not _in_function(node):
                add("js-top-level-await", line)
            elif ntype == "for_in_statement" and not _in_function(node):
                if any(c.type == "await" for c in node.children):
                    add("js-top-level-await", line)
            elif ntype == "using_declaration" and not _in_function(node):
                if any(c.type == "await" for c in node.children):
                    add("js-top-level-await", line)

        # --- String and template checks (`js-layout-isolation`, `js-spelled-key`) ---
        # `js-spelled-key`: a notice's or error's words name no key; the step they point
        # to is a press the panel's field offers (`panel/field-readings.js`, `press`). The
        # rule matches a dash or semicolon followed by a shortcut doing something ("— v
        # shows them", "; g i resumes it"), past counts and articles ("— 3 changes").
        if ntype == "string":
            val = _string_value(node)
            if val is not None:
                if want("js-layout-isolation") and not opts.allow_layout_classes:
                    if m := layout_re.search(val):
                        add("js-layout-isolation", line, name=m.group(1))
                if want("js-spelled-key") and _SPELLED_KEY_RE.search(val):
                    add("js-spelled-key", line)

        elif ntype == "template_string":
            for child in node.named_children:
                if child.type != "string_fragment":
                    continue
                chunk = _decode_js_escapes(_text(child))
                cline = child.start_point[0] + 1
                if want("js-layout-isolation") and not opts.allow_layout_classes:
                    if m := layout_re.search(chunk):
                        add("js-layout-isolation", cline, name=m.group(1))
                if want("js-spelled-key") and _SPELLED_KEY_RE.search(chunk):
                    add("js-spelled-key", cline)

        # --- js-scroll-write (assignments) ---
        # A script moves a box through the scroll owners (`readings/landing-scroll.js`
        # `scrollIntoView`, bounded `within` the one box that may move; `dom/scrolling.js`
        # `scrollToEnd`/`moveScrollerBy`). A sum written into `scrollTop` or `scrollLeft`
        # hand-rolls a reveal with its own reading of the band and edge; a script that
        # sets an offset outright says so with `scrollTo`, which the runtime hears by
        # its scroll events (`runtime/dom/arrivals.js`).
        elif ntype in ("assignment_expression", "augmented_assignment_expression"):
            left = node.child_by_field_name("left")
            obj_name, prop = _member_parts(left)
            if want("js-scroll-write") and not opts.allow_scroll_assign:
                if prop in ("scrollTop", "scrollLeft"):
                    add("js-scroll-write", line, kind="assign", name=prop)

        # --- Member / subscript expressions ---
        elif ntype in ("member_expression", "subscript_expression"):
            obj_name, prop_name = _member_parts(node)
            if prop_name == "randomUUID" and want("js-random-uuid"):
                add("js-random-uuid", line)
            if (
                obj_name == "history"
                and prop_name in ("pushState", "replaceState")
                and want("js-history-write")
                and not opts.allow_history
            ):
                add("js-history-write", line, name=prop_name)
            if (
                obj_name in ("window", "globalThis")
                and prop_name in _RENDERING_GLOBALS
                and want("js-rendering-global")
                and not opts.allow_rendering_globals
            ):
                add("js-rendering-global", line, name=prop_name)
            if opts.is_package:
                if (
                    obj_name == "document"
                    and prop_name == "cookie"
                    and want("js-widget-state")
                ):
                    add("js-widget-state", line, name="document.cookie")
                if (
                    obj_name in ("window", "globalThis")
                    and prop_name in _STORAGE_GLOBALS
                    and want("js-widget-state")
                ):
                    add("js-widget-state", line, name=prop_name)
                if (
                    obj_name == "Intl"
                    and prop_name == "RelativeTimeFormat"
                    and want("js-widget-time")
                ):
                    add("js-widget-time", line)

        # --- Bare identifier references ---
        elif ntype == "identifier" and _is_bare_identifier_ref(node):
            name = _text(node)
            if (
                name in _RENDERING_GLOBALS
                and name not in declared_locals
                and want("js-rendering-global")
                and not opts.allow_rendering_globals
            ):
                add("js-rendering-global", line, name=name)
            if name == "focusDestination" and want("js-placement"):
                parent = node.parent
                if not (
                    parent is not None
                    and parent.type == "call_expression"
                    and parent.child_by_field_name("function") == node
                ):
                    add("js-placement", line, kind="focus-destination-ref")
            if opts.is_package:
                if (
                    name in _STORAGE_GLOBALS
                    and name not in declared_locals
                    and want("js-widget-state")
                ):
                    add("js-widget-state", line, name=name)
                if name in ("LeafElement", "LitElement") and want(
                    "js-widget-component"
                ):
                    add("js-widget-component", line, kind="lit-class", name=name)

        # --- Call expressions ---
        elif ntype == "call_expression":
            fn = node.child_by_field_name("function")
            args = _call_args(node)

            fn_ident = _text(fn) if fn is not None and fn.type == "identifier" else None
            obj_name, prop_name = _member_parts(fn)

            # --- js-children-spread ---
            # Effect UI's `.children` takes a list as one argument and flattens it; a
            # spread copies the list into call arguments and exceeds the engine's
            # argument limit on long lists.
            if prop_name == "children" and want("js-children-spread"):
                for arg in args:
                    if arg.type == "spread_element":
                        add("js-children-spread", arg.start_point[0] + 1)

            # --- js-placement ---
            # Every focus the runtime and packages place says what moved the user there
            # (`focusDestination(node, cause)` in `dom/focus.js`, or `HtmlCommand.focus`),
            # since that call is the only place that knows whether it is a route or a
            # return. A plain `.focus()` publishes as the user's own move. The rule knows
            # the element method by its shape (no arg or an options object), so a method
            # taking a key like `focus(entryKey, cause)` stays allowed, and `window.focus()`,
            # which brings a framed document input and puts the user on no element, too. CodeMirror's
            # `EditorView.scrollIntoView` and Effect UI's `HtmlCommand.scrollIntoView`
            # (resolved from `/vendor/*.js` imports) are not the native DOM method.
            if want("js-placement"):
                if prop_name in ("scrollIntoView", "scrollIntoViewIfNeeded"):
                    if not (
                        prop_name == "scrollIntoView"
                        and obj_name in vendor_reveal_names
                    ):
                        add("js-placement", line, kind="scroll-into-view")
                elif fn_ident == "focusDestination":
                    if len(args) < 2:
                        add("js-placement", line, kind="focus-destination-cause")
                elif (
                    prop_name == "focus"
                    and obj_name != "window"
                    and not opts.allow_focus
                    and (
                        len(args) == 0 or (len(args) == 1 and _is_options_like(args[0]))
                    )
                ):
                    add("js-placement", line, kind="focus")

            # --- js-scroll-write (calls) ---
            # Every `scrollTo`/`scroll`/`scrollBy` says how it moves the box (`behavior`);
            # left out, the box's own `scroll-behavior` decides, which a page may set to
            # smooth so a writer reading layout right after reads before the glide ends.
            # Widgets declaring `"bound": "end"` follow new entries automatically.
            if want("js-scroll-write"):
                called = fn_ident or prop_name
                if called in ("scrollTo", "scroll", "scrollBy"):
                    unsaid = len(args) == 2 or (
                        len(args) >= 1
                        and args[0].type == "object"
                        and not _has_behavior_option(args[0])
                    )
                    if unsaid:
                        add(
                            "js-scroll-write",
                            line,
                            kind="missing-behavior",
                            name=called,
                        )
                if opts.is_bound_end_widget and called in (
                    "scrollTo",
                    "scrollBy",
                    "scrollIntoView",
                ):
                    if not (
                        called == "scrollIntoView" and obj_name in vendor_reveal_names
                    ):
                        add("js-scroll-write", line, kind="bound-end", name=called)

            # --- js-focus-listener, js-widget-keyboard ---
            # A listener on the whole page that hears an element's focus (`focusin` and
            # `focusout` in either phase, `focus` and `blur` in capture) reads where the
            # user is, which `dom/focus.js` owns; its header says why. The window's own
            # `focus` and `blur`, in the bubble phase, say whether the window has focus.
            # A widget's keys go through `withKeys` rather than a page-wide `keydown`.
            target = (
                _page_listener(fn, fn_ident, args, declared_locals) if args else None
            )
            if target:
                events = [v for a in args if (v := _string_value(a)) is not None]
                capturing = any(_is_capture_option(a) for a in args)
                focus = next(
                    (
                        ev
                        for ev in events
                        if ev in _BUBBLING_FOCUS_EVENTS
                        or (ev in _FOCUS_EVENTS and capturing)
                    ),
                    None,
                )
                if focus and want("js-focus-listener"):
                    add("js-focus-listener", line, event=focus, target=target)
                key = next((ev for ev in events if ev in _KEY_EVENTS), None)
                if key and opts.is_package and want("js-widget-keyboard"):
                    add("js-widget-keyboard", line, event=key)

            # Package-specific high-precision JS convention rules
            if opts.is_package:
                # Direct `attachShadow`
                if prop_name == "attachShadow" and want("js-widget-component"):
                    add(
                        "js-widget-component",
                        line,
                        kind="attach-shadow",
                        name="attachShadow",
                    )
                # Web Animations API `.animate([...], ...)` with array keyframes
                if (
                    prop_name == "animate"
                    and args
                    and args[0].type == "array"
                    and want("js-widget-motion")
                ):
                    add("js-widget-motion", line)
                # `matchMedia(...)` querying viewport width
                if want("js-widget-viewport-width"):
                    if (
                        fn_ident == "matchMedia" and "matchMedia" not in declared_locals
                    ) or (
                        obj_name in ("window", "globalThis")
                        and prop_name == "matchMedia"
                    ):
                        if args:
                            q = _string_value(args[0]) or (
                                _template_text(args[0])
                                if args[0].type == "template_string"
                                else ""
                            )
                            if _WIDTH_MEDIA_RE.search(q):
                                add("js-widget-viewport-width", line, query=q)

    return findings
