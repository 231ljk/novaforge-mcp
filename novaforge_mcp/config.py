"""Runtime configuration for NovaForge MCP Server.

Everything comes from environment variables so the server can run unchanged
under stdio (desktop AI clients) or HTTP (remote / multi-device).
"""

from __future__ import annotations

import os
from pathlib import Path

HOME = Path.home()

DEFAULT_WORKSPACE = Path(
    os.environ.get("NOVAFORGE_MCP_WORKSPACE")
    or Path.cwd()
).resolve()

# Home Assistant REST bridge (used for device control when configured).
HA_URL = os.environ.get("NOVAFORGE_HA_URL", "").rstrip("/")
HA_TOKEN = os.environ.get("NOVAFORGE_HA_TOKEN", "")

# Dangerous capabilities stay off unless explicitly enabled.
ALLOW_EXEC = os.environ.get("NOVAFORGE_MCP_ALLOW_EXEC", "0") == "1"
ALLOW_DEVICE_WRITE = os.environ.get("NOVAFORGE_MCP_ALLOW_DEVICE_WRITE", "1") == "1"

# HTTP transport.
HTTP_HOST = os.environ.get("NOVAFORGE_MCP_HOST", "127.0.0.1")
HTTP_PORT = int(os.environ.get("NOVAFORGE_MCP_PORT", "8737"))
HTTP_TOKEN = os.environ.get("NOVAFORGE_MCP_TOKEN", "")

# Paths that must never be written by tools, even inside the workspace.
SENSITIVE_PARTS = {
    ".ssh", ".gnupg", ".aws", ".kube", ".git", ".svn",
    "id_rsa", "id_ed25519", ".env", "credentials", "secrets",
}

# Executable whitelist for code.run.
EXEC_ALLOWLIST = {
    "python", "python3", "py", "pip", "node", "npm", "npx",
    "git", "pytest", "gradle", "gradlew", "java", "javac",
    "adb", "cmake", "make", "esptool.py", "platformio",
}

MAX_WRITE_BYTES = 2 * 1024 * 1024
MAX_OUTPUT_CHARS = 20000