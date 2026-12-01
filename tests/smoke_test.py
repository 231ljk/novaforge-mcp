#!/usr/bin/env python3
"""Protocol smoke test: stdio-style message handling + HTTP transport.

Run:  python tests/smoke_test.py
Exit code 0 means every check passed.
"""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from novaforge_mcp import config  # noqa: E402
from novaforge_mcp.protocol import NovaForgeServer  # noqa: E402
from novaforge_mcp.transports import _make_handler  # noqa: E402

PASS = 0
FAIL = 0


def check(label: str, ok: bool, detail: str = "") -> None:
    global PASS, FAIL
    if ok:
        PASS += 1
        print(f"PASS  {label}")
    else:
        FAIL += 1
        print(f"FAIL  {label}  {detail}")


def main() -> int:
    workdir = Path(tempfile.mkdtemp(prefix="novaforge-mcp-test-"))
    config.DEFAULT_WORKSPACE = workdir.resolve()
    config.ALLOW_EXEC = False
    config.HA_URL = ""
    srv = NovaForgeServer()

    # --- stdio / protocol layer -----------------------------------------
    init = srv.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                       "params": {"protocolVersion": "2025-06-18",
                                  "clientInfo": {"name": "smoke", "version": "1"}}})
    check("initialize returns serverInfo", init["result"]["serverInfo"]["name"] == "novaforge-mcp")

    tools = srv.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    names = [t["name"] for t in tools["result"]["tools"]]
    check("tools/list exposes 9 tools", len(names) == 9, str(names))

    notif = srv.handle({"jsonrpc": "2.0", "method": "notifications/initialized"})
    check("notification returns no response", notif is None)

    ping = srv.handle({"jsonrpc": "2.0", "id": 3, "method": "ping"})
    check("ping answered", ping["result"] == {})

    write = srv.handle({"jsonrpc": "2.0", "id": 4, "method": "tools/call",
                        "params": {"name": "code.write",
                                   "arguments": {"path": "hello.txt", "content": "hi"}}})
    check("code.write creates file", (workdir / "hello.txt").exists(), str(write))

    listing = srv.handle({"jsonrpc": "2.0", "id": 5, "method": "tools/call",
                          "params": {"name": "workspace.list", "arguments": {}}})
    check("workspace.list sees the file", "hello.txt" in json.dumps(listing))

    escape = srv.handle({"jsonrpc": "2.0", "id": 6, "method": "tools/call",
                         "params": {"name": "code.write",
                                    "arguments": {"path": "../../escape.txt", "content": "x"}}})
    check("path escape rejected", escape["result"].get("isError") is True, str(escape))

    sensitive = srv.handle({"jsonrpc": "2.0", "id": 7, "method": "tools/call",
                            "params": {"name": "code.write",
                                       "arguments": {"path": ".ssh/config", "content": "x"}}})
    check("sensitive path rejected", sensitive["result"].get("isError") is True)

    blocked = srv.handle({"jsonrpc": "2.0", "id": 8, "method": "tools/call",
                          "params": {"name": "code.run", "arguments": {"command": "python -V"}}})
    check("code.run blocked by default", blocked["result"].get("isError") is True)

    device = srv.handle({"jsonrpc": "2.0", "id": 9, "method": "tools/call",
                         "params": {"name": "device.list", "arguments": {}}})
    check("device.list reports unconfigured HA", device["result"].get("isError") is True)

    bad = srv.handle({"jsonrpc": "2.0", "id": 10, "method": "no/such/method"})
    check("unknown method -> error", "error" in bad)

    # --- HTTP transport --------------------------------------------------
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), _make_handler(srv))
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{port}"

    with urllib.request.urlopen(f"{base}/health", timeout=5) as r:
        health = json.loads(r.read().decode("utf-8"))
    check("GET /health ok", health.get("status") == "ok")

    req = urllib.request.Request(
        f"{base}/mcp",
        data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as r:
        body = json.loads(r.read().decode("utf-8"))
    check("POST /mcp tools/list", len(body["result"]["tools"]) == 9)

    notif_req = urllib.request.Request(
        f"{base}/mcp",
        data=json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(notif_req, timeout=5) as r:
        check("POST notification -> 202", r.status == 202)

    try:
        urllib.request.urlopen(f"{base}/nope", timeout=5)
        check("unknown route -> 404", False)
    except urllib.error.HTTPError as exc:
        check("unknown route -> 404", exc.code == 404)

    httpd.shutdown()

    print(f"\n{PASS} passed, {FAIL} failed")
    return 0 if FAIL == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
