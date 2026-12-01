"""Tool catalog: JSON Schema definitions exposed through tools/list."""

from __future__ import annotations

from typing import Any, Dict, List

TOOLS: List[Dict[str, Any]] = [
    {
        "name": "workspace.list",
        "description": "List files and folders inside the NovaForge workspace sandbox.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "Relative path inside the workspace (default: root)."},
                "max_entries": {"type": "integer", "minimum": 1, "maximum": 1000, "default": 200},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "code.write",
        "description": "Create or overwrite a text file inside the workspace sandbox.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "Relative file path."},
                "content": {"type": "string", "description": "UTF-8 text content."},
                "overwrite": {"type": "boolean", "default": False},
            },
            "required": ["path", "content"],
            "additionalProperties": False,
        },
    },
    {
        "name": "code.scaffold",
        "description": "Generate a project skeleton. Templates: python-cli, ha-integration, mcp-server.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Project / integration display name."},
                "template": {"type": "string", "enum": ["python-cli", "ha-integration", "mcp-server"], "default": "python-cli"},
                "path": {"type": "string", "description": "Parent directory inside the workspace."},
            },
            "required": ["name"],
            "additionalProperties": False,
        },
    },
    {
        "name": "code.run",
        "description": "Run an allowlisted build/test command inside the workspace (requires NOVAFORGE_MCP_ALLOW_EXEC=1).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "command": {"type": "string", "description": "Full command line, first token must be allowlisted."},
                "timeout": {"type": "integer", "minimum": 1, "maximum": 600, "default": 60},
            },
            "required": ["command"],
            "additionalProperties": False,
        },
    },
    {
        "name": "device.list",
        "description": "List smart-home entities bridged through Home Assistant.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "domain": {"type": "string", "description": "Optional domain filter, e.g. light / switch / sensor."},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "device.state",
        "description": "Read current state and attributes of one entity.",
        "inputSchema": {
            "type": "object",
            "properties": {"entity_id": {"type": "string"}},
            "required": ["entity_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "device.set",
        "description": "Turn a device on/off/toggle or set brightness level.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "entity_id": {"type": "string"},
                "action": {"type": "string", "enum": ["on", "off", "toggle", "level"]},
                "value": {"type": ["integer", "string", "null"], "description": "Brightness 0-255 when action=level."},
            },
            "required": ["entity_id", "action"],
            "additionalProperties": False,
        },
    },
    {
        "name": "ha.call_service",
        "description": "Call any Home Assistant service (escape hatch for advanced automation).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "domain": {"type": "string"},
                "service": {"type": "string"},
                "data": {"type": "object"},
            },
            "required": ["domain", "service"],
            "additionalProperties": False,
        },
    },
    {
        "name": "kb.search",
        "description": "Full-text search across project docs and source files in the workspace.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "path": {"type": "string", "description": "Relative root to search (default: workspace root)."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 10},
            },
            "required": ["query"],
            "additionalProperties": False,
        },
    },
]