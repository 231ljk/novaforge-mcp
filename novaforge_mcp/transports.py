"""Transports: newline-delimited JSON over stdio, and Streamable HTTP (POST JSON)."""

from __future__ import annotations

import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict

from . import config
from .protocol import NovaForgeServer


# --------------------------------------------------------------------------
# stdio
# --------------------------------------------------------------------------
def serve_stdio(server: NovaForgeServer | None = None) -> None:
    srv = server or NovaForgeServer()
    stdout = sys.stdout
    # Protocol requires clean JSON on stdout; force UTF-8 and no BOM.
    try:
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
        stdout.reconfigure(encoding="utf-8", newline="\n")
    except (AttributeError, ValueError):  # pragma: no cover
        pass

    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        response = srv.handle_line(line)
        if response is None:
            continue
        stdout.write(response + "\n")
        stdout.flush()


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------
def _make_handler(server: NovaForgeServer):
    class Handler(BaseHTTPRequestHandler):
        server_version = f"{server.name}/{server.version}"
        protocol_version = "HTTP/1.1"

        # -- helpers -----------------------------------------------------
        def _send(self, code: int, payload: Any, ctype: str = "application/json") -> None:
            body = payload if isinstance(payload, bytes) else json.dumps(
                payload, ensure_ascii=False
            ).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _authorized(self) -> bool:
            if not config.HTTP_TOKEN:
                return True
            header = self.headers.get("Authorization", "")
            return header == f"Bearer {config.HTTP_TOKEN}"

        def log_message(self, fmt: str, *args: Any) -> None:  # quieter logs
            sys.stderr.write("[http] " + (fmt % args) + "\n")

        # -- routes ------------------------------------------------------
        def do_GET(self) -> None:
            if self.path in ("/health", "/healthz"):
                self._send(200, {"status": "ok", **server.describe()})
            elif self.path == "/mcp":
                # SSE stream is optional; advertise capability via headers only.
                self._send(405, {"error": "use POST /mcp for JSON-RPC requests"})
            else:
                self._send(404, {"error": "not found"})

        def do_POST(self) -> None:
            if self.path.rstrip("/") != "/mcp":
                self._send(404, {"error": "not found"})
                return
            if not self._authorized():
                self._send(401, {"error": "unauthorized"})
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length).decode("utf-8", "replace") if length else ""
            except (ValueError, OSError):
                self._send(400, {"error": "bad request body"})
                return

            try:
                message = json.loads(raw) if raw.strip() else None
            except json.JSONDecodeError as exc:
                self._send(200, {"jsonrpc": "2.0", "id": None,
                                 "error": {"code": -32700, "message": f"parse error: {exc}"}})
                return

            if message is None:
                self._send(400, {"error": "empty body"})
                return
            if isinstance(message, list):
                results = [r for r in (server.handle(m) for m in message) if r is not None]
                if not results:
                    self._send(202, b"", "application/json")
                else:
                    self._send(200, results)
                return

            response = server.handle(message)
            if response is None:
                self._send(202, b"", "application/json")
            else:
                self._send(200, response)

        def do_DELETE(self) -> None:
            # Session termination is a no-op for the stateless server.
            self._send(204, b"", "application/json")

    return Handler


def serve_http(server: NovaForgeServer | None = None) -> None:
    srv = server or NovaForgeServer()
    httpd = ThreadingHTTPServer((config.HTTP_HOST, config.HTTP_PORT), _make_handler(srv))
    info = srv.describe()
    sys.stderr.write(
        f"[{info['name']}] HTTP listening on http://{config.HTTP_HOST}:{config.HTTP_PORT}/mcp "
        f"(tools={len(info['tools'])}, workspace={info['workspace']})\n"
    )
    sys.stderr.flush()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


def serve_http_background(port: int | None = None) -> threading.Thread:
    """Start HTTP transport in a daemon thread (dual-transport mode)."""
    if port:
        config.HTTP_PORT = port
    thread = threading.Thread(target=serve_http, name="novaforge-http", daemon=True)
    thread.start()
    return thread