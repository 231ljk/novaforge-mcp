"""MCP protocol layer: JSON-RPC 2.0 request handling, transport agnostic."""

from __future__ import annotations

import json
from typing import Any, Dict

from . import __version__, config, skills
from .security import ToolError, truncate
from .tool_specs import TOOLS
from .tools import call_tool

PROTOCOL_VERSION = "2025-06-18"
SUPPORTED_versions = {"2025-06-18", "2025-03-26", "2024-11-05"}

PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603


def _result(msg_id: Any, result: Dict[str, Any]) -> Dict[str, Any]:
    return {"jsonrpc": "2.0", "id": msg_id, "result": result}


def _error(msg_id: Any, code: int, message: str) -> Dict[str, Any]:
    return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}}


class NovaForgeServer:
    """Stateless MCP server; one instance can serve stdio or HTTP."""

    name = "novaforge-mcp"
    version = __version__

    # -- lifecycle ---------------------------------------------------------
    def initialize(self, params: Dict[str, Any]) -> Dict[str, Any]:
        requested = params.get("protocolVersion")
        version = requested if requested in SUPPORTED_versions else PROTOCOL_VERSION
        return {
            "protocolVersion": version,
            "capabilities": {
                "tools": {"listChanged": False},
                "resources": {"listChanged": False, "subscribe": False},
            },
            "serverInfo": {"name": self.name, "version": self.version},
            "instructions": (
                "NovaForge MCP server: workspace code generation, sandboxed command "
                "execution, Home Assistant device control and the official NovaForge "
                "skill library. Call skill.list to see available skills and skill.get "
                "to load one before improvising a procedure. All file paths are "
                "confined to the configured workspace sandbox."
            ),
        }

    def list_tools(self) -> Dict[str, Any]:
        return {"tools": TOOLS}

    def call_tool(self, params: Dict[str, Any]) -> Dict[str, Any]:
        name = params.get("name")
        if not isinstance(name, str):
            raise ToolError("tool name is required")
        args = params.get("arguments") or {}
        if not isinstance(args, dict):
            raise ToolError("arguments must be an object")
        try:
            payload = call_tool(name, args)
        except ToolError as exc:
            return {
                "content": [{"type": "text", "text": f"error: {exc}"}],
                "isError": True,
            }
        return {
            "content": [{"type": "text", "text": truncate(json.dumps(payload, ensure_ascii=False, indent=2))}],
            "isError": False,
            "structuredContent": payload,
        }

    def list_resources(self) -> Dict[str, Any]:
        try:
            return skills.list_resources()
        except Exception:  # noqa: BLE001 - resource listing must never break init
            return {"resources": []}

    def read_resource(self, params: Dict[str, Any]) -> Dict[str, Any]:
        uri = params.get("uri")
        if not isinstance(uri, str):
            raise ToolError("resource uri is required")
        payload = skills.read_resource(uri)
        return {
            "contents": [
                {
                    "uri": uri,
                    "mimeType": "text/markdown",
                    "text": payload["content"],
                }
            ]
        }

    # -- dispatcher --------------------------------------------------------
    def handle(self, message: Dict[str, Any]) -> Dict[str, Any] | None:
        """Handle one JSON-RPC message. Returns None for notifications."""
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            return _error(None, INVALID_REQUEST, "invalid jsonrpc envelope")

        method = message.get("method")
        msg_id = message.get("id")
        params = message.get("params") or {}
        is_notification = "id" not in message

        if is_notification:
            # notifications/initialized, notifications/cancelled ... no reply
            return None

        handlers = {
            "initialize": self.initialize,
            "ping": lambda _p: {},
            "tools/list": lambda _p: self.list_tools(),
            "tools/call": self.call_tool,
            "resources/list": lambda _p: self.list_resources(),
            "resources/read": self.read_resource,
        }
        fn = handlers.get(method)
        if fn is None:
            return _error(msg_id, METHOD_NOT_FOUND, f"method not found: {method}")
        try:
            return _result(msg_id, fn(params if isinstance(params, dict) else {}))
        except ToolError as exc:
            return _error(msg_id, INVALID_PARAMS, str(exc))
        except Exception as exc:  # noqa: BLE001 - never crash the transport
            return _error(msg_id, INTERNAL_ERROR, f"{type(exc).__name__}: {exc}")

    # -- convenience -------------------------------------------------------
    def handle_line(self, line: str) -> str | None:
        line = line.strip()
        if not line:
            return None
        try:
            parsed = json.loads(line)
        except json.JSONDecodeError as exc:
            return json.dumps(_error(None, PARSE_ERROR, f"parse error: {exc}"))

        if isinstance(parsed, list):  # batch support
            out = [r for r in (self.handle(m) for m in parsed) if r is not None]
            return json.dumps(out, ensure_ascii=False) if out else None

        response = self.handle(parsed)
        return json.dumps(response, ensure_ascii=False) if response is not None else None

    def describe(self) -> Dict[str, Any]:
        return {
            "name": self.name,
            "version": self.version,
            "protocol": PROTOCOL_VERSION,
            "tools": [t["name"] for t in TOOLS],
            "skills": [s["name"] for s in skills.iter_skills()],
            "skills_root": str(skills.skills_root()),
            "workspace": str(config.DEFAULT_WORKSPACE),
            "ha_bridge": bool(config.HA_URL and config.HA_TOKEN),
            "exec_enabled": config.ALLOW_EXEC,
        }