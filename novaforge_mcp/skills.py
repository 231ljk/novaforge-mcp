"""Official NovaForge skill library.

Every skill is a directory with a ``SKILL.md`` file: YAML-ish front matter
(name / title / description / version / tags) plus a Markdown body that a
model can follow directly. Because the content is plain text reachable over
MCP, *any* AI client can use the library: native-skill clients may copy the
directory, everything else calls ``skill.list`` / ``skill.get``.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Dict, List, Tuple

from . import config
from .security import ToolError, truncate

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
FRONT_KEY_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$")
SKILL_FILE = "SKILL.md"


# --------------------------------------------------------------------------
# discovery
# --------------------------------------------------------------------------
def skills_root() -> Path:
    """Resolve the skill library root, honouring NOVAFORGE_SKILLS_DIR."""
    for candidate in config.SKILLS_DIR_CANDIDATES:
        path = Path(candidate).expanduser()
        if path.is_dir():
            return path.resolve()
    return Path(config.SKILLS_DIR_CANDIDATES[0]).expanduser().resolve()


def _split_front_matter(text: str) -> Tuple[Dict[str, Any], str]:
    """Return (metadata, body). Tolerates files without front matter."""
    if not text.startswith("---"):
        return {}, text
    lines = text.splitlines()
    meta: Dict[str, Any] = {}
    end = None
    for idx in range(1, len(lines)):
        line = lines[idx].strip()
        if line == "---":
            end = idx
            break
        match = FRONT_KEY_RE.match(line)
        if not match:
            continue
        key, raw = match.group(1), match.group(2).strip()
        if raw.startswith("[") and raw.endswith("]"):
            meta[key] = [item.strip().strip("\"'") for item in raw[1:-1].split(",") if item.strip()]
        else:
            meta[key] = raw.strip("\"'")
    if end is None:
        return {}, text
    return meta, "\n".join(lines[end + 1:]).lstrip("\n")


def _load(skill_dir: Path) -> Dict[str, Any] | None:
    skill_file = skill_dir / SKILL_FILE
    if not skill_file.is_file():
        return None
    try:
        text = skill_file.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    meta, body = _split_front_matter(text)
    name = str(meta.get("name") or skill_dir.name)
    tags = meta.get("tags") or []
    if isinstance(tags, str):
        tags = [tags]
    return {
        "name": name,
        "title": str(meta.get("title") or name),
        "description": str(meta.get("description") or ""),
        "version": str(meta.get("version") or "0.0.0"),
        "license": str(meta.get("license") or "MIT"),
        "tags": [str(t) for t in tags],
        "path": skill_dir,
        "file": skill_file,
        "body": body,
    }


def iter_skills() -> List[Dict[str, Any]]:
    base = skills_root()
    if not base.is_dir():
        return []
    found: List[Dict[str, Any]] = []
    for entry in sorted(base.iterdir(), key=lambda p: p.name.lower()):
        if not entry.is_dir() or entry.name.startswith((".", "_")):
            continue
        loaded = _load(entry)
        if loaded is not None:
            found.append(loaded)
    return found


def _public(item: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "name": item["name"],
        "title": item["title"],
        "description": item["description"],
        "version": item["version"],
        "tags": item["tags"],
        "license": item["license"],
        "uri": f"skill://{item['name']}/{SKILL_FILE}",
    }


# --------------------------------------------------------------------------
# tools
# --------------------------------------------------------------------------
def skill_list(args: Dict[str, Any]) -> Dict[str, Any]:
    tag = str(args.get("tag") or "").strip().lower()
    query = str(args.get("query") or "").strip().lower()
    items = iter_skills()
    if tag:
        items = [s for s in items if tag in [t.lower() for t in s["tags"]]]
    if query:
        items = [
            s for s in items
            if query in s["name"].lower()
            or query in s["title"].lower()
            or query in s["description"].lower()
        ]
    return {
        "root": str(skills_root()),
        "count": len(items),
        "skills": [_public(s) for s in items],
        "usage": (
            "Call skill.get with a name to load the full instructions, then follow "
            "them. Skills are official NovaForge procedures; prefer them over guessing."
        ),
    }


def skill_get(args: Dict[str, Any]) -> Dict[str, Any]:
    name = str(args.get("name") or "").strip()
    if not NAME_RE.match(name):
        raise ToolError("invalid skill name (lowercase letters, digits, hyphen)")
    target = None
    for item in iter_skills():
        if item["name"] == name or item["path"].name == name:
            target = item
            break
    if target is None:
        available = ", ".join(s["name"] for s in iter_skills()) or "none"
        raise ToolError(f"unknown skill: {name} (available: {available})")

    rel = str(args.get("path") or SKILL_FILE).strip() or SKILL_FILE
    candidate = (target["path"] / rel).resolve()
    try:
        candidate.relative_to(target["path"].resolve())
    except ValueError:
        raise ToolError("path escapes the skill directory")
    if not candidate.is_file():
        raise ToolError(f"file not found in skill: {rel}")

    text = candidate.read_text(encoding="utf-8", errors="replace")
    limit = args.get("max_chars")
    if isinstance(limit, int) and limit > 0:
        text = text[:limit]
    files = sorted(
        str(p.relative_to(target["path"]).as_posix())
        for p in target["path"].rglob("*")
        if p.is_file()
    )
    payload = _public(target)
    payload.update(
        {
            "path": rel,
            "files": files,
            "content": truncate(text),
            "length": len(text),
        }
    )
    return payload


def skill_search(args: Dict[str, Any]) -> Dict[str, Any]:
    query = str(args.get("query") or "").strip()
    if len(query) < 2:
        raise ToolError("query must be at least 2 characters")
    limit = args.get("limit")
    limit = limit if isinstance(limit, int) and 1 <= limit <= 50 else 10
    needle = query.lower()
    hits: List[Dict[str, Any]] = []
    for item in iter_skills():
        for idx, line in enumerate(item["body"].splitlines(), 1):
            if needle in line.lower():
                hits.append(
                    {
                        "skill": item["name"],
                        "line": idx,
                        "text": line.strip()[:240],
                        "uri": f"skill://{item['name']}/{SKILL_FILE}",
                    }
                )
                if len(hits) >= limit:
                    break
        if len(hits) >= limit:
            break
    return {"query": query, "count": len(hits), "hits": hits}


# --------------------------------------------------------------------------
# MCP resources (so resource-only clients see the library too)
# --------------------------------------------------------------------------
def list_resources() -> Dict[str, Any]:
    resources = []
    for item in iter_skills():
        resources.append(
            {
                "uri": f"skill://{item['name']}/{SKILL_FILE}",
                "name": item["name"],
                "title": item["title"],
                "description": item["description"],
                "mimeType": "text/markdown",
            }
        )
    return {"resources": resources}


def read_resource(uri: str) -> Dict[str, Any]:
    if not uri.startswith("skill://"):
        raise ToolError(f"unsupported resource uri: {uri}")
    rest = uri[len("skill://"):]
    name, _, rel = rest.partition("/")
    return skill_get({"name": name, "path": rel or SKILL_FILE})
