"""Antigravity's local Language Server endpoint (`ANTIGRAVITY_ENDPOINT`),
`ConversationService/GetConversation` polling, and session liveness
(`antigravity_session_lives`).

In Antigravity Desktop App one shared `language_server` process hosts every
conversation, so process liveness alone keeps archived or deleted conversations
alive until the app restarts. This module stands in `base`, beside
`codex_transcript.py`, so both `service.session_lives` and
`harnesses/antigravity.py` share one endpoint record and one `REGISTRY_READ_S`
conversation cache without a cycle through `harnesses`."""

from __future__ import annotations

import json
import time

from leaf.base.machine import pid_alive
from leaf.base.page_memory import REGISTRY_READ_S, Slot, once
from leaf.base.state import STRING, Record, described, object_schema, session_file

_ANTIGRAVITY_ENDPOINT_SCHEMA = object_schema(
    {
        "address": described("The language server host:port.", STRING),
        "token": described(
            "The CSRF token authenticating local calls (empty string on agy CLI).",
            STRING,
        ),
        "pid": described(
            "The Antigravity language server or CLI process.",
            {"type": "integer"},
        ),
    },
    {
        "exe": described(
            "The binary carrying `agentapi` (ANTIGRAVITY_AGENTAPI_EXE).",
            STRING,
        ),
        "app_data": described(
            "Antigravity's product data directory (ANTIGRAVITY_APP_DATA_DIR).",
            STRING,
        ),
    },
)

ANTIGRAVITY_ENDPOINT = Record(
    "antigravity",
    described(
        "The Antigravity language server endpoint a session's environment named "
        "(`ANTIGRAVITY_LS_ADDRESS`), in the state home's `sessions/<digest>.antigravity` "
        "(mode 0600), used to query live status and wake an idle conversation through "
        "`agentapi`.",
        _ANTIGRAVITY_ENDPOINT_SCHEMA,
    ),
    since=66,
)

_NOT_FOUND = object()

# Antigravity ConversationService polling cache (`REGISTRY_READ_S` cadence) and
# bounded negative cache for CLI `(address, pid)` pairs where ConversationService
# returns 404 UNIMPLEMENTED.
_antigravity_conversations = Slot()
_antigravity_no_conversation_service: set[tuple[str, int]] = set()


def antigravity_endpoint(session_id: str) -> dict | None:
    """The live Antigravity Language Server endpoint recorded for `session_id`,
    or None if absent or its process has exited."""
    record = ANTIGRAVITY_ENDPOINT.read(session_file(session_id, "antigravity"))
    if record is not None and pid_alive(record["pid"]):
        return record
    return None


def _conversation_lookup(session_id: str) -> dict | object | None:
    endpoint = antigravity_endpoint(session_id)
    if endpoint is None:
        return None
    key = (endpoint["address"], endpoint["pid"])
    if key in _antigravity_no_conversation_service:
        return None
    bucket = time.monotonic() // REGISTRY_READ_S
    entries = _antigravity_conversations.get(bucket, dict)
    return once(
        entries,
        (session_id, key, endpoint["token"]),
        lambda: _fetch_antigravity_conversation(session_id, endpoint),
    )


def antigravity_conversation(session_id: str) -> dict | None:
    """Read `session_id` from `product.v1.ConversationService/GetConversation`,
    cached per `REGISTRY_READ_S` bucket across all sessions in the process.
    Returns None on `agy` CLI (unimplemented 404), missing conversation, or
    network error."""
    result = _conversation_lookup(session_id)
    return result if isinstance(result, dict) else None


def antigravity_session_lives(session_id: str, pid: int) -> bool:
    """Whether an Antigravity session still lives: its language server or CLI
    process (`pid`) is alive, and, where `ConversationService/GetConversation`
    answers for it, the conversation is neither archived nor deleted (`not_found`).

    In `agy` CLI (404 UNIMPLEMENTED), without a recorded endpoint, or on a
    transient loopback failure, process liveness decides so a live session is
    never retired on an unreachable RPC."""
    if not pid_alive(pid):
        return False
    result = _conversation_lookup(session_id)
    if result is _NOT_FOUND:
        return False
    if (
        isinstance(result, dict)
        and (result.get("annotations") or {}).get("archived") is True
    ):
        return False
    return True


def _fetch_antigravity_conversation(
    session_id: str, endpoint: dict
) -> dict | object | None:
    import urllib.error
    import urllib.request

    address = endpoint["address"]
    headers = {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
    }
    if endpoint["token"]:
        headers["x-antigravity-csrf-token"] = endpoint["token"]
    request = urllib.request.Request(
        f"http://{address}/product.v1.ConversationService/GetConversation",
        data=json.dumps({"conversationId": session_id}).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    # Bypass HTTP_PROXY/http_proxy so local CSRF tokens never leave loopback.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=1.5) as response:
            parsed = json.loads(response.read().decode("utf-8"))
            return parsed if isinstance(parsed, dict) else None
    except urllib.error.HTTPError as error:
        with error:
            if error.code == 404:
                # Connect maps both UNIMPLEMENTED (`agy` CLI) and per-conversation
                # NOT_FOUND (`{"code": "not_found", ...}` on Desktop App) to HTTP 404.
                # Only cache the LS address as lacking ConversationService when the
                # procedure itself is missing; return `_NOT_FOUND` when this
                # conversation is gone.
                try:
                    body = json.loads(error.read().decode("utf-8", errors="replace"))
                except (OSError, ValueError):
                    body = None
                if isinstance(body, dict) and body.get("code") == "not_found":
                    return _NOT_FOUND
                if len(_antigravity_no_conversation_service) >= 64:
                    _antigravity_no_conversation_service.clear()
                _antigravity_no_conversation_service.add((address, endpoint["pid"]))
        return None
    except (OSError, ValueError):
        return None
