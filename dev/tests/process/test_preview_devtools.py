"""Opt-in Effect UI DevTools bridge for `leaf-dev preview --devtools`."""

import json
import urllib.request

from click.testing import CliRunner
from interact_support import ROOT, STATED_TIMEOUT, available_loopback_port

from leaf.pages.hosting import TemporaryPageServer
from leaf_dev.commands import preview
from leaf_dev.commands._preview_devtools import (
    DEVTOOLS_CLIENT_PATH,
    DevToolsProcess,
    devtools_endpoint,
)
from leaf_dev.example_data import named_source
from leaf_dev.page_fixtures import leaf_in_process, prepare_page, read_fixture


def test_devtools_flag_rejects_incompatible_preview_modes():
    runner = CliRunner()
    for args in (
        ["--devtools", "--user"],
        ["--devtools", "--export"],
        ["--devtools", "--base"],
        ["--devtools-port", "4775", "--user"],
    ):
        result = runner.invoke(preview.preview, ["triage-board", *args])
        assert result.exit_code != 0
        assert "--devtools" in result.output


def test_devtools_process_and_endpoint_inject_client_and_answer_mcp(tmp_path):
    port = available_loopback_port()
    devtools = DevToolsProcess(ROOT, tmp_path / "devtools", port)
    try:
        assert devtools.running
        assert devtools.url == f"http://127.0.0.1:{port}"
        assert devtools.mcp_url == f"http://127.0.0.1:{port}/mcp"
        assert len(devtools.client_bytes) > 0

        # The DevTools MCP endpoint answers JSON-RPC initialize over Streamable HTTP.
        init = json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "test", "version": "1.0"},
                },
            }
        ).encode()
        req = urllib.request.Request(
            devtools.mcp_url,
            data=init,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            },
        )
        with urllib.request.urlopen(req, timeout=STATED_TIMEOUT) as response:
            reply = json.loads(response.read().decode())
        assert reply["result"]["serverInfo"]["name"] == "effect-ui-devtools"

        # The endpoint injects the meta tag (naming the server and client module) ahead of /leaf.js.
        page = tmp_path / "page"
        prepare_page(
            page,
            read_fixture(named_source("triage-board"), runtime=ROOT, base=ROOT),
            leaf_in_process,
        )
        with TemporaryPageServer(
            page,
            page_options={
                "endpoint": devtools_endpoint(devtools.url, devtools.client_bytes)
            },
        ) as server:
            with urllib.request.urlopen(server.url, timeout=STATED_TIMEOUT) as response:
                assert response.status == 200
                html = response.read().decode("utf-8")
            meta_at = html.find('name="effect-ui-devtools"')
            leaf_module_at = html.rfind("/leaf.js")
            assert 0 < meta_at < leaf_module_at
            assert DEVTOOLS_CLIENT_PATH in html[meta_at:leaf_module_at]

            with urllib.request.urlopen(
                f"{server.origin}{DEVTOOLS_CLIENT_PATH}?t={server.token}",
                timeout=STATED_TIMEOUT,
            ) as response:
                assert response.status == 200
                assert "javascript" in response.headers.get("Content-Type", "")
                client = response.read()
            assert client == devtools.client_bytes
    finally:
        devtools.stop()
    assert not devtools.running
