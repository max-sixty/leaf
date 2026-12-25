"""Tests scheduled by the measured cost of their boundary."""

import json

import pytest
from interact_support import command_notes, page_packages
from leaf_support import kernel_registry
from model.interact_contract import vocabulary

from leaf.source import vocabulary as vocabulary_model
from leaf_dev.page_fixtures import package_selection_args


def _init_notes(page_dir):
    return command_notes(
        "page",
        "init",
        *package_selection_args((*page_packages(), "./.leaf")),
        str(page_dir),
    )


@pytest.mark.parametrize("key", ["kinds", "ownership", "protocol"])
def test_the_kernel_event_contract_is_not_a_layer_extension(page_dir, tmp_path, key):
    """A layer cannot change the event kinds, their ownership, or the protocol
    numbering them, so every page's vocabulary carries the kernel's of the Leaf
    reading it."""
    overlay = tmp_path / ".leaf"
    overlay.mkdir(parents=True)
    registry = vocabulary(page_dir)
    if key == "kinds":
        registry["$events"][key]["signal"] = registry["$events"][key]["error"]
    elif key == "ownership":
        registry["$events"][key]["browser_discard"] = []
    else:
        # Equal to a protocol of 1 in Python, and still not the kernel's number.
        registry["$events"][key] = True
    (overlay / "registry.json").write_text(json.dumps(registry))
    shipped = kernel_registry()["$events"][key]

    _init_notes(page_dir)
    assert vocabulary_model.load_registry(page_dir)["$events"][key] == shipped

    (overlay / "registry.json").write_text(json.dumps({"$events": {key: None}}))
    _init_notes(page_dir)
    assert vocabulary_model.load_registry(page_dir)["$events"][key] == shipped
