"""A TCP proxy between the browser and a Leaf server, whose faults a caller picks per
request. Runs its own asyncio loop in a thread. Every request is one line in `log`."""

import asyncio
import json
import threading
import time

PORTAL = b"<!doctype html><title>Sign in</title><h1>Sign in to Wi-Fi</h1>"


class Request:
    def __init__(self, method, target, headers, body):
        self.method, self.target, self.headers, self.body = (
            method,
            target,
            headers,
            body,
        )
        self.path = target.split("?")[0]

    @property
    def kind(self):
        for name in ("event", "state", "news", "draft", "drafts", "interaction"):
            if self.path == f"/api/{name}":
                return name
        if self.path == "/" or self.path.startswith(("/versions/", "/revisions/r")):
            return "document"
        return "other"

    @property
    def json(self):
        try:
            return json.loads(self.body)
        except ValueError:
            return None


class Proxy:
    def __init__(self, upstream):
        self.upstream = upstream
        self.rule = lambda request: "pass"
        self.offline = False  # every connection is reset
        self.blackhole = False  # connections stand, nothing passes
        self.stalled = set()  # writers of news streams that relay nothing more
        self.streams = set()
        self.hung = set()
        self.live = set()
        self.log = []
        self.started = time.monotonic()
        self.port = None
        self._ready = threading.Event()
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()
        self._ready.wait()

    def _run(self):
        self.loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self.loop)

        async def main():
            self.server = await asyncio.start_server(self._serve, "127.0.0.1", 0)
            self.port = self.server.sockets[0].getsockname()[1]
            self._ready.set()
            await self.server.serve_forever()

        try:
            self.loop.run_until_complete(main())
        except asyncio.CancelledError:
            pass

    def call(self, function):
        """Run `function` on the loop and return its result."""
        done = threading.Event()
        box = {}

        def run():
            try:
                box["value"] = function()
            finally:
                done.set()

        self.loop.call_soon_threadsafe(run)
        done.wait(10)
        return box.get("value")

    def go_offline(self):
        self.offline = True
        self.call(lambda: [w.transport.abort() for w in list(self.live)])

    def go_blackhole(self):
        self.blackhole = True

    def stall_news(self):
        self.call(lambda: self.stalled.update(self.streams))

    def close_news(self):
        self.call(lambda: [w.transport.abort() for w in list(self.streams)])

    def release_hung(self):
        """End what hangs, as a NAT that forgets a connection does once traffic comes."""
        self.call(lambda: [w.transport.abort() for w in list(self.hung)])

    def heal(self):
        self.rule = lambda request: "pass"
        self.offline = self.blackhole = False

    def note(self, request, action, status=None):
        body = request.json if request.kind in ("event", "draft") else None
        self.log.append(
            {
                "t": round(time.monotonic() - self.started, 3),
                "kind": request.kind,
                "method": request.method,
                "path": request.target[:60],
                "action": action,
                "status": status,
                **(
                    {
                        "event": body.get("kind"),
                        "attempt": body.get("attempt")
                        or (body.get("record") or {}).get("attempt"),
                    }
                    if isinstance(body, dict)
                    else {}
                ),
            }
        )

    async def _read_request(self, reader):
        head = await reader.readuntil(b"\r\n\r\n")
        lines = head.decode("latin-1").split("\r\n")
        method, target, _ = lines[0].split(" ", 2)
        headers = [line.split(":", 1) for line in lines[1:] if line]
        headers = [(name.strip(), value.strip()) for name, value in headers]
        length = next(
            (int(v) for n, v in headers if n.lower() == "content-length"), 0
        )
        body = await reader.readexactly(length) if length else b""
        return Request(method, target, headers, body)

    async def _hang(self, writer):
        self.hung.add(writer)
        try:
            while not writer.transport.is_closing():
                await asyncio.sleep(0.2)
        finally:
            self.hung.discard(writer)

    async def _serve(self, reader, writer):
        self.live.add(writer)
        try:
            if self.offline:
                writer.transport.abort()
                return
            request = await self._read_request(reader)
            if self.offline:
                writer.transport.abort()
                return
            if self.blackhole:
                self.note(request, "blackhole")
                await self._hang(writer)
                return
            action = self.rule(request) or "pass"
            await self._act(request, writer, action)
        except (
            asyncio.IncompleteReadError,
            ConnectionError,
            asyncio.LimitOverrunError,
            OSError,
        ):
            pass
        finally:
            self.live.discard(writer)
            if not writer.transport.is_closing():
                writer.close()

    async def _reply(self, writer, status, body, ctype="text/plain", extra=()):
        reasons = {200: "OK", 302: "Found"}
        head = [
            f"HTTP/1.1 {status} {reasons.get(status, 'Error')}",
            f"Content-Type: {ctype}",
            f"Content-Length: {len(body)}",
            "Connection: close",
            *extra,
        ]
        writer.write(("\r\n".join(head) + "\r\n\r\n").encode() + body)
        await writer.drain()

    async def _fetch(self, request):
        """The upstream's whole answer, its head and its body."""
        reader, writer = await self._send(request)
        try:
            return await reader.read()
        finally:
            writer.close()

    async def _send(self, request):
        reader, writer = await asyncio.open_connection("127.0.0.1", self.upstream)
        lines = [f"{request.method} {request.target} HTTP/1.1"]
        lines += [
            f"{name}: {value}"
            for name, value in request.headers
            if name.lower() not in ("connection", "keep-alive")
        ]
        lines.append("Connection: close")
        writer.write(("\r\n".join(lines) + "\r\n\r\n").encode("latin-1") + request.body)
        await writer.drain()
        return reader, writer

    async def _act(self, request, writer, action):
        name, _, argument = action.partition(":")
        seconds = float(argument) if argument else 0
        if name == "drop_before":
            self.note(request, action)
            writer.transport.abort()
            return
        if name == "hang_before":
            self.note(request, action)
            await self._hang(writer)
            return
        if name in ("500", "502", "503", "504"):
            self.note(request, action)
            await self._reply(writer, int(name), b"upstream is unavailable")
            return
        if name == "404":
            self.note(request, action)
            await self._reply(writer, 404, b"no such tunnel")
            return
        if name == "portal":
            self.note(request, action)
            await self._reply(writer, 200, PORTAL, "text/html")
            return
        if name == "json":  # a middlebox's own JSON
            self.note(request, action)
            await self._reply(
                writer, 200, b'{"error":"login required"}', "application/json"
            )
            return
        if name == "null":
            self.note(request, action)
            await self._reply(writer, 200, b"null", "application/json")
            return
        if name == "redirect":
            self.note(request, action)
            if request.path == "/__login":
                await self._reply(writer, 200, PORTAL, "text/html")
            else:
                await self._reply(
                    writer, 302, b"", extra=("Location: /__login",)
                )
            return
        if request.path == "/__login":
            await self._reply(writer, 200, PORTAL, "text/html")
            return
        if name == "delay_before":
            await asyncio.sleep(seconds)
        if request.kind == "news":
            await self._relay_news(request, writer, action)
            return
        try:
            answer = await self._fetch(request)
        except OSError:
            self.note(request, action + "!refused")
            writer.transport.abort()
            return
        status = answer[9:12].decode("latin-1") if answer else None
        self.note(request, action, status)
        if name == "drop_after" or not answer:
            writer.transport.abort()
            return
        if name == "hang_after":
            await self._hang(writer)
            return
        if name in ("500_after", "502_after"):
            await self._reply(writer, int(name[:3]), b"upstream timed out")
            return
        if name == "portal_after":
            await self._reply(writer, 200, PORTAL, "text/html")
            return
        if name == "delay_after":
            await asyncio.sleep(seconds)
            if self.offline:
                writer.transport.abort()
                return
        if self.blackhole:
            await self._hang(writer)
            return
        if name == "cut":
            end = answer.find(b"\r\n\r\n") + 4
            answer = answer[: end + max(1, (len(answer) - end) // 2)]
        writer.write(answer)
        await writer.drain()

    async def _relay_news(self, request, writer, action):
        try:
            reader, up = await self._send(request)
        except OSError:
            self.note(request, action + "!refused")
            writer.transport.abort()
            return
        self.note(request, action)
        self.streams.add(writer)
        try:
            while True:
                chunk = await reader.read(65536)
                if not chunk:
                    break
                if writer in self.stalled or self.blackhole:
                    self.stalled.add(writer)
                    continue
                if writer.transport.is_closing():
                    break
                writer.write(chunk)
                await writer.drain()
            if writer in self.stalled:
                await self._hang(writer)
        finally:
            self.streams.discard(writer)
            self.stalled.discard(writer)
            up.close()
