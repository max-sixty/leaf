"""The page's render reading: what the latest render check, by `page check --render` or
the page's server (`handover_pass`, which decides when one is kept), read of one
revision with the page's data as it then stood. Beside its findings it keeps what each
visual drew (`drawn_visuals`): the parts it offered a thread, and whether the page puts
a thread on a part the visual didn't draw on the whole visual, as it does for a visual
that draws a part on request or once it can (`drawsAbsentParts` in
`state/visual-parts.js`). `leaf page state` lists the parts, and targeted
`leaf page state <page> <visual-id>` draws and caches them on demand (`write_visuals`)
without overwriting the full render reading `handover_pass` tracks, so an agent naming a
part takes its id from what the page drew without running a full multi-width render
check. `leaf thread create --part` and `leaf thread reply --part` read both, and refuse a
part the page would show nowhere (`anchor_capture.drawn_part`). Where neither holds the
page as it stands, as for a revision the reply itself makes live, they take the part and
say it wasn't checked. The render check names each open thread that stands on such a
part, however it came there, among its findings (`anchor_capture.undrawn_threads`).

The reading holds only while the page shows the revision and holds the data the reading
read. Until a check or on-demand visual draw reads the page again, whole-page `page
state` lists no parts while targeted `page state <page> <visual-id>` draws the page
itself (`server/render/drawn-anchor.ts`, via `render_check.command.drawn_visuals`).
That happens after a data update, which changes no revision but can change what a visual
draws, as clearing a trace's recording removes its rows. It happens too after a check of
an older revision finishes after a newer one's and replaces its reading. A Leaf update
that changes a widget's part ids while the revision stands leaves the old ids in the
reading until that check, so until then `--part` names the old ids and may refuse a new
one; keying the reading by the execution identity too
(`runtime_selection.execution_identity`) would compose the page's layer for every `page
state`.

A visual lists the parts it draws when the check reads it, so a part it finds only when
asked for it, or draws only while a view of it is open, may be missing from the list
and still be one the visual can show. Such a visual gives `find` or `reveal`
(`extending-leaf.md`, "Threads, visual parts, and margin contributions"), so the page
puts a thread on a part missing from the list on the whole visual until the visual draws
it, and `thread create`/`reply` admits the part rather than refusing it."""

from pathlib import Path

from leaf.base.state import (
    STRING,
    Record,
    described,
    object_schema,
    page_key,
    state_home,
)

_VISUALS_SCHEMA = described(
    "What each visual in the page drew at the desktop window, by the "
    "visual's id (`drawnVisuals` in `render-probes/widgets.js`); empty "
    "where the check stopped before it read them.",
    {
        "type": "object",
        "additionalProperties": object_schema(
            {
                "parts": described(
                    "The parts the visual offered a thread.",
                    {
                        "type": "array",
                        "items": object_schema({"id": STRING, "label": STRING}),
                    },
                ),
                "whole": described(
                    "Whether the page puts a thread on a part the "
                    "visual didn't draw on the whole visual, rather "
                    "than nowhere (`drawsAbsentParts`).",
                    {"type": "boolean"},
                ),
            }
        ),
    },
)

READING = Record(
    "render-reading",
    described(
        "The latest render check of a page, by `page check --render` or its server "
        "(`handover_pass`), in the state home's "
        "`render-readings/<page key>.json`. Disposable: without it, a revision is read "
        "again.",
        object_schema(
            {
                "page": described("The page directory.", STRING),
                "digest": described(
                    "The artifact digest of the revision read.", STRING
                ),
                "data": described(
                    "The version of the page's data the check read the page with "
                    "(`data.data_version`); null where the check never read the page, "
                    "as where it overran its deadline.",
                    {"type": ["string", "null"]},
                ),
                "findings": described(
                    "What it found (`findings.Finding.json`), every finding of which "
                    "the agent has heard.",
                    {"type": "array", "items": {"type": "object"}},
                ),
                "visuals": _VISUALS_SCHEMA,
            }
        ),
    ),
    since=57,
)

VISUALS = Record(
    "drawn-visuals",
    described(
        "The latest single-pass visual-parts reading of a page, by on-demand "
        "`render_check.command.drawn_visuals` (`server/render/drawn-anchor.ts`), in the state home's "
        "`drawn-visuals/<page key>.json`. Disposable and separate from "
        "`render-reading` so caching visuals never marks a revision render-checked "
        "for `handover_pass`.",
        object_schema(
            {
                "page": described("The page directory.", STRING),
                "digest": described(
                    "The artifact digest of the revision read.", STRING
                ),
                "data": described(
                    "The version of the page's data the probe read the page with "
                    "(`data.data_version`).",
                    STRING,
                ),
                "visuals": _VISUALS_SCHEMA,
            }
        ),
    ),
    since=74,
)


def _reading_path(page_dir: Path) -> Path:
    return state_home() / "render-readings" / f"{page_key(page_dir)}.json"


def _visuals_path(page_dir: Path) -> Path:
    return state_home() / "drawn-visuals" / f"{page_key(page_dir)}.json"


def clear_reading(page_dir: Path) -> None:
    """Remove the cached render reading for `page_dir`, across record shapes."""
    READING.remove_all(_reading_path(page_dir))


def read_reading(page_dir: Path) -> dict | None:
    return READING.read(_reading_path(page_dir))


def write_reading(
    page_dir: Path,
    digest: str,
    data: str | None,
    findings: list[dict],
    visuals: dict[str, dict],
) -> None:
    path = _reading_path(page_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    READING.write(
        path,
        {
            "page": str(page_dir),
            "digest": digest,
            "data": data,
            "findings": findings,
            "visuals": visuals,
        },
    )


def write_visuals(
    page_dir: Path,
    digest: str,
    data: str,
    visuals: dict[str, dict],
) -> None:
    """Cache single-pass drawn visuals for `(digest, data)` without altering the
    page's full render reading (`READING`)."""
    path = _visuals_path(page_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    VISUALS.write(
        path,
        {
            "page": str(page_dir),
            "digest": digest,
            "data": data,
            "visuals": visuals,
        },
    )


def drawn_visuals(page_dir: Path, digest: str, data: str) -> dict[str, dict]:
    """What each visual drew, by the visual's id, where the page's render reading or
    on-demand visual cache read the revision `digest` with the data version `data`: its
    `parts`, each an `id` and `label`, and `whole`; none where neither read that pair."""
    reading = read_reading(page_dir)
    if (
        reading is not None
        and (reading["digest"], reading["data"]) == (digest, data)
        and reading["visuals"]
    ):
        return reading["visuals"]
    cached = VISUALS.read(_visuals_path(page_dir))
    if cached is not None and (cached["digest"], cached["data"]) == (digest, data):
        return cached["visuals"]
    return {}
