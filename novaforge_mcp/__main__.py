"""Entry point: `python -m novaforge_mcp [--transport stdio|http|both]`."""

from __future__ import annotations

import argparse
import json
import sys

from . import __version__, config
from .protocol import NovaForgeServer


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="novaforge-mcp", description="NovaForge MCP server")
    parser.add_argument("--transport", choices=["stdio", "http", "both"], default="stdio")
    parser.add_argument("--host", default=config.HTTP_HOST)
    parser.add_argument("--port", type=int, default=config.HTTP_PORT)
    parser.add_argument("--workspace", default=str(config.DEFAULT_WORKSPACE))
    parser.add_argument("--describe", action="store_true", help="print capabilities as JSON and exit")
    parser.add_argument("--version", action="version", version=f"novaforge-mcp {__version__}")
    args = parser.parse_args(argv)

    config.DEFAULT_WORKSPACE = __import__("pathlib").Path(args.workspace).resolve()
    config.HTTP_HOST = args.host
    config.HTTP_PORT = args.port

    server = NovaForgeServer()

    if args.describe:
        print(json.dumps(server.describe(), ensure_ascii=False, indent=2))
        return 0

    if args.transport == "http":
        from .transports import serve_http
        serve_http(server)
        return 0

    if args.transport == "both":
        from .transports import serve_http_background, serve_stdio
        serve_http_background()
        serve_stdio(server)
        return 0

    from .transports import serve_stdio
    serve_stdio(server)
    return 0


if __name__ == "__main__":
    sys.exit(main())