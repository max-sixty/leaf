#!/usr/bin/env -S uv run --script --quiet
# /// script
# requires-python = ">=3.11"
# dependencies = ["click>=8.2", "pillow>=12.1"]
# ///
"""Index a Playwright format-9 or format-10 trace archive for Leaf's trace widgets.

Stdout is the complete manifest for `leaf data set`. The images go to the page's media
through the Leaf launcher (`--leaf`, or `LEAF_BIN` from `leaf package run`).

- Never extract the archive to disk by its own paths: entries are read in memory.
- Of an action's `params`, the manifest keeps the selector and key alone. Every page user
  receives the manifest, so don't add URLs or filled values to it.
- Each stream keeps its own monotonic clock. Within a phase, the snapshot, the
  screenshot and the accessibility tree are taken at separate moments, so each records
  its time. Input events carry none.
- A call without a page id takes the page of its own captures where they name one page,
  and otherwise none. Don't guess a page from the nearest frame.
- A tree node's path names the node within that phase only, not the live element.

Playwright's trace format is internal, so any other version is refused, and supporting
one is a deliberate change here. A damaged archive isn't diagnosed.
"""

import hashlib
import io
import json
import subprocess
import tempfile
from pathlib import Path
from zipfile import BadZipFile, ZipFile

import click
from PIL import Image


class TraceError(ValueError):
    """The archive cannot supply the review evidence this package presents."""


def _digest(value):
    return hashlib.sha256(value.encode()).hexdigest()[:16]


def _group_contexts(calls, stream_name):
    """The titles of the tracing groups around each call, outermost first. A
    group's list includes its own title, and a repeated title appears once. A parent
    outside the stream adds no title. A cycle is refused."""
    contexts = {}
    for call_id in calls:
        chain, seen = [], set()
        current = call_id
        while current in calls and current not in contexts:
            if current in seen:
                raise TraceError(f"{stream_name}: action parentId cycle at {current!r}")
            seen.add(current)
            chain.append(current)
            current = calls[current].get("parentId")
        inherited = contexts.get(current, ())
        for child_id in reversed(chain):
            event = calls[child_id]
            if (
                event.get("class") == "Tracing"
                and event.get("method") == "tracingGroup"
            ):
                title = event["title"]
                if title not in inherited:
                    inherited = (*inherited, title)
            contexts[child_id] = inherited
    return contexts


def _input(event, native_input, phases, viewport):
    """The selector, key, point and viewport of a call's input, or None for a call
    without any."""
    if native_input is None:
        # An `action` record can carry its input itself, and a call with an
        # action-phase snapshot took input even where nothing records the point.
        if (
            event.get("point") is None
            and event.get("inputSnapshot") is None
            and "action" not in phases
        ):
            return None
        native_input = event
    params = event.get("params", {})
    return {field: params.get(field) for field in ("selector", "key")} | {
        "point": native_input.get("point"),
        "viewport": viewport,
    }


class _StreamCaptures:
    """One stream's pages and captured call phases. Page and call ids are unique only
    within a stream, so each stream has its own."""

    def __init__(self, identity: str):
        self.identity = identity
        self.pages = {}
        self.phases = {}
        self.input_viewports = {}

    def page_key(self, native_id):
        key = f"{self.identity}-page-{_digest(native_id)}"
        self.pages[key] = {"id": key, "stream": self.identity, "pageId": native_id}
        return key

    def phase(self, capture):
        """Use the first capture's time until a main-frame snapshot supplies one."""
        phases = self.phases.setdefault(capture["callId"], {})
        return phases.setdefault(
            capture["phase"],
            {
                "pageId": self.page_key(capture["pageId"]),
                "timestamp": capture["timestamp"],
                "imageId": None,
                "tree": None,
            },
        )


def _nodes(tree):
    """The nodes of an ARIA JSON tree, each named by its path there."""
    result = []

    def walk(children, prefix):
        for index, child in enumerate(children):
            path = f"{prefix}/{index}" if prefix else str(index)
            if isinstance(child, str):
                child = {"text": child}
            result.append(
                {
                    "path": path,
                    "role": child.get("role"),
                    "name": child.get("name"),
                    "text": child.get("text"),
                    "box": child.get("box"),
                }
            )
            walk(child.get("children", []), f"{path}/children")

    walk(tree, "")
    return result


def _media(page, launcher, images):
    """The URLs of `images`, in order. `leaf page media` stores each with its original
    bytes."""
    with tempfile.TemporaryDirectory(prefix="leaf-playwright-images-") as scratch:
        paths = []
        for index, (raw, suffix) in enumerate(images):
            path = Path(scratch) / f"{index}{suffix}"
            path.write_bytes(raw)
            paths.append(path)
        urls = []
        # A trace may hold more images than one command line can name.
        for start in range(0, len(paths), 100):
            completed = subprocess.run(
                [
                    str(launcher),
                    "page",
                    "media",
                    str(page),
                    *map(str, paths[start : start + 100]),
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            if completed.returncode:
                raise TraceError(
                    f"Leaf page media failed: {completed.stdout.strip() or completed.stderr.strip()}"
                )
            urls += [file["path"] for file in json.loads(completed.stdout)["files"]]
        return urls


def import_trace(
    trace: Path, *, page: Path, launcher: Path, viewer_url: str | None = None
) -> dict:
    """The manifest of `trace`, whose images it stores as media of `page`."""
    archive_bytes = trace.read_bytes()
    archive_hash = hashlib.sha256(archive_bytes).hexdigest()
    prefix = f"trace-{archive_hash}"
    streams, pages, actions, images, rasters = [], {}, [], [], []
    formats = set()
    with ZipFile(io.BytesIO(archive_bytes)) as archive:
        read = archive.read
        stream_names = sorted(
            name for name in archive.namelist() if name.endswith(".trace")
        )
        for stream_name in stream_names:
            events = [
                json.loads(line)
                for line in read(stream_name).splitlines()
                if line.strip()
            ]
            context = events[0]
            if context.get("type") != "context-options" or context.get(
                "version"
            ) not in (9, 10):
                raise TraceError(
                    f"{stream_name}: unsupported trace format {context.get('version')!r}; this package reads formats 9 and 10"
                )
            formats.add(context["version"])
            stream_id = f"{prefix}-stream-{_digest(stream_name)}"
            streams.append(
                {
                    "id": stream_id,
                    "origin": context["origin"],
                    **{
                        field: context.get(field)
                        for field in ("playwrightVersion", "wallTime", "monotonicTime")
                    },
                }
            )
            calls, inputs = {}, {}
            capture = _StreamCaptures(stream_id)

            for index, event in enumerate(events[1:], 1):
                kind = event.get("type")
                if kind in {"before", "action"}:
                    calls[event["callId"]] = dict(event)
                elif kind == "input":
                    inputs[event["callId"]] = event
                elif kind == "after":
                    calls[event["callId"]].update(event)
                elif kind == "event" and event.get("method") in {"page", "pageClosed"}:
                    capture.page_key(event["params"]["pageId"])
                elif kind == "frame-snapshot":
                    snapshot = event["snapshot"]
                    if snapshot.get("isMainFrame"):
                        capture.phase(snapshot)["timestamp"] = snapshot["timestamp"]
                        if snapshot["phase"] == "action" and "viewport" in snapshot:
                            capture.input_viewports[snapshot["callId"]] = snapshot[
                                "viewport"
                            ]
                elif kind in {"screencast-frame", "screenshot"}:
                    raw = read(event["file"])
                    suffix = ".jpg" if kind == "screencast-frame" else ".png"
                    with Image.open(io.BytesIO(raw)) as image:
                        width, height = image.size
                    image_id = f"{stream_id}-image-{index}"
                    is_checkpoint = kind == "screenshot"
                    images.append(
                        {
                            "id": image_id,
                            "pageId": capture.page_key(event["pageId"]),
                            "stream": stream_id,
                            "timestamp": event["timestamp"],
                            "kind": "checkpoint" if is_checkpoint else "frame",
                            "url": "",
                            "width": width,
                            "height": height,
                            "callId": event["callId"] if is_checkpoint else None,
                            "phase": event["phase"] if is_checkpoint else None,
                        }
                    )
                    rasters.append((raw, suffix))
                    if is_checkpoint:
                        capture.phase(event)["imageId"] = image_id
                elif kind == "aria-snapshot":
                    capture.phase(event)["tree"] = {
                        "timestamp": event["timestamp"],
                        "nodes": _nodes(json.loads(read(event["file"]))),
                    }

            group_contexts = _group_contexts(calls, stream_name)
            for call_id, event in calls.items():
                phases = capture.phases.get(call_id, {})
                captured_pages = {held["pageId"] for held in phases.values()}
                native_page = event.get("pageId")
                action_page = (
                    capture.page_key(native_page)
                    if native_page
                    else next(iter(captured_pages))
                    if len(captured_pages) == 1
                    else None
                )
                title = (
                    event.get("title")
                    or event.get("apiName")
                    or f"{event.get('class', 'API')}.{event.get('method', 'call')}"
                )
                if not (
                    event.get("class") == "Tracing"
                    and event.get("method") == "tracingGroup"
                ):
                    title = " · ".join(
                        [label for label in group_contexts[call_id] if label != title]
                        + [title]
                    )
                detail = event.get("params", {}).get("key")
                if isinstance(detail, str) and detail:
                    title = f"{title} · {detail}"
                error = event.get("error")
                if isinstance(error, dict):
                    error = error["message"]
                actions.append(
                    {
                        "id": f"{stream_id}-call-{_digest(call_id)}",
                        "stream": stream_id,
                        "callId": call_id,
                        "pageId": action_page,
                        "method": event["method"],
                        "input": _input(
                            event,
                            inputs.get(call_id),
                            phases,
                            capture.input_viewports.get(call_id),
                        ),
                        "title": title,
                        "groups": list(group_contexts[call_id]),
                        "startTime": event["startTime"],
                        "endTime": event.get("endTime"),
                        "error": error,
                        "phases": phases,
                    }
                )
            pages.update(capture.pages)

    if len(formats) != 1:
        raise TraceError("An archive must contain trace streams of one format")
    archive_format = formats.pop()
    urls = _media(page, launcher, rasters)
    for image, url in zip(images, urls, strict=True):
        image["url"] = url
    result = {
        "archive": {"sha256": archive_hash, "format": archive_format},
        "streams": streams,
        "pages": list(pages.values()),
        "actions": actions,
        "images": images,
    }
    if viewer_url is not None:
        result["viewerUrl"] = viewer_url
    return result


@click.command()
@click.argument("trace", type=click.Path(exists=True, dir_okay=False, path_type=Path))
@click.option(
    "--page",
    required=True,
    type=click.Path(exists=True, file_okay=False, path_type=Path),
)
@click.option(
    "--leaf",
    "launcher",
    envvar="LEAF_BIN",
    show_envvar=True,
    required=True,
    type=click.Path(exists=True, dir_okay=False, path_type=Path),
    help="Leaf launcher, which `leaf package run` sets.",
)
@click.option(
    "--viewer-url",
    default=None,
    help="Optional running Playwright viewer for this same unchanged archive.",
)
def main(trace, page, launcher, viewer_url):
    """Import native TRACE rasters into PAGE and write review JSON on stdout."""
    try:
        value = import_trace(
            trace,
            page=page.resolve(),
            launcher=launcher.resolve(),
            viewer_url=viewer_url,
        )
    except (TraceError, KeyError, BadZipFile, json.JSONDecodeError) as error:
        raise click.ClickException(f"import_trace: {error}") from error
    click.echo(json.dumps(value, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
