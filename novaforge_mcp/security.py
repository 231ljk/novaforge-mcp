"""Sandboxing helpers: path containment, sensitive-path filtering, redaction."""

from __future__ import annotations

from pathlib import Path

from . import config


class ToolError(Exception):
    """Raised for user-facing tool failures (returned as isError results)."""


def resolve_in_workspace(rel_path: str, must_exist: bool = False) -> Path:
    """Resolve `rel_path` strictly inside the configured workspace."""
    if rel_path is None:
        raise ToolError("path is required")

    raw = Path(rel_path)
    base = config.DEFAULT_WORKSPACE
    target = raw if raw.is_absolute() else (base / raw)
    try:
        target = target.resolve(strict=False)
    except OSError as exc:  # pragma: no cover - unusual filesystem state
        raise ToolError(f"invalid path: {exc}") from exc

    if target != base and base not in target.parents:
        raise ToolError(
            f"path escapes workspace: {target} (workspace={base})"
        )

    for part in target.parts:
        if part.lower() in config.SENSITIVE_PARTS:
            raise ToolError(f"refusing to touch sensitive path component: {part}")

    if must_exist and not target.exists():
        raise ToolError(f"path does not exist: {target}")
    return target


def redact(text: str) -> str:
    """Strip obvious secrets from command output before it reaches the model."""
    out = []
    for line in text.splitlines():
        low = line.lower()
        if any(k in low for k in ("passwd", "password", "secret", "token=", "api_key")):
            out.append("<redacted line>")
        else:
            out.append(line)
    return "\n".join(out)


def truncate(text: str, limit: int = config.MAX_OUTPUT_CHARS) -> str:
    if len(text) <= limit:
        return text
    return text[:limit] + f"\n...[truncated {len(text) - limit} chars]"