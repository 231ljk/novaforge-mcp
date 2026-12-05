// NovaForge MCP 远程服务端（Cloudflare Workers 版）
// 与 deploy/deno/main.ts 逻辑一致，仅入口适配 Workers ESM fetch handler
// 只读服务：技能库与资源由服务器托管，客户端不下载任何文件。
// 端点：POST /mcp （JSON-RPC 2.0），GET /healthz

const REPO = "231ljk/novaforge-mcp";
const BRANCH = "main";
// 多源取文：CDN/raw 任一可用即可，最后回落到 GitHub Contents API（base64）
const RAW_BASE = "https://raw.githubusercontent.com/" + REPO + "/" + BRANCH + "/";
const CDN_BASE = "https://cdn.jsdelivr.net/gh/" + REPO + "@" + BRANCH + "/";
const API_BASE = "https://api.github.com/repos/" + REPO + "/contents/";

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, authorization, mcp-protocol-version",
  "access-control-allow-methods": "POST, GET, OPTIONS",
};

type SkillMeta = { name: string; title: string; summary: string; tags: string[]; path: string };

let cache: { at: number; skills: SkillMeta[] } = { at: 0, skills: [] };

function b64ToUtf8(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function fetchText(path: string): Promise<string> {
  const urls = [RAW_BASE + path, CDN_BASE + path, API_BASE + path + "?ref=" + BRANCH];
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { "user-agent": "novaforge-mcp-remote" } });
      if (!r.ok) continue;
      if (u.indexOf(API_BASE) === 0) {
        const j = (await r.json()) as { content?: string; encoding?: string };
        if (!j || !j.content) continue;
        return b64ToUtf8(j.content);
      }
      return await r.text();
    } catch (_) { /* 尝试下一个源 */ }
  }
  return "";
}

async function listSkillNames(): Promise<string[]> {
  // 首选 INDEX.json（一次请求拿全量清单），失败再用 Contents API 列目录
  const idx = await fetchText("skills/INDEX.json");
  if (idx) {
    try {
      const j = JSON.parse(idx) as { skills?: Array<{ name?: string }> };
      const names = (j.skills || []).map((s) => String(s && s.name || "")).filter((n) => /^[a-z0-9-]+$/.test(n));
      if (names.length > 0) return names;
    } catch (_) { /* 落到目录列举 */ }
  }
  try {
    const r = await fetch(API_BASE + "skills?ref=" + BRANCH, {
      headers: { "user-agent": "novaforge-mcp-remote" },
    });
    if (r.ok) {
      const list = (await r.json()) as Array<{ name: string; type: string }>;
      const dirs = list.filter((x) => x.type === "dir").map((x) => x.name).filter((n) => /^[a-z0-9-]+$/.test(n));
      if (dirs.length > 0) return dirs;
    }
  } catch (_) { /* 忽略 */ }
  return [];
}

async function loadSkills(): Promise<SkillMeta[]> {
  if (cache.skills.length > 0 && Date.now() - cache.at < 300000) return cache.skills;
  const names = await listSkillNames();
  const out: SkillMeta[] = [];
  for (const d of names) {
    const md = await readSkill(d);
    if (!md) continue;
    out.push(metaFrom(d, md));
  }
  if (out.length > 0) cache = { at: Date.now(), skills: out };
  return out.length > 0 ? out : cache.skills;
}

async function readSkill(name: string): Promise<string> {
  if (!/^[a-z0-9-]+$/.test(name)) return "";
  return await fetchText("skills/" + name + "/SKILL.md");
}

function metaFrom(name: string, md: string): SkillMeta {
  const lines = md.split("\n");
  let title = name;
  const fm = md.match(/^---\n([\s\S]*?)\n---/);
  if (fm) {
    const tn = fm[1].match(/name:\s*(.+)/);
    if (tn) title = tn[1].trim();
  }
  const h1 = lines.find((l) => l.startsWith("# "));
  if (h1) title = h1.replace(/^#\s+/, "").trim();
  const body = md.replace(/^---\n[\s\S]*?\n---/, "");
  const para = body.split("\n").find((l) => l.trim().length > 24 && !l.trim().startsWith("#") && !l.trim().startsWith("|"));
  return {
    name,
    title,
    summary: (para || "").trim().slice(0, 160),
    tags: name.split("-").slice(1),
    path: "skill://" + name + "/SKILL.md",
  };
}
const TOOLS = [
  {
    name: "skill.list",
    description: "列出 NovaForge 官方技能库里的全部 SKILL.md 技能（名称、标题、摘要、标签）。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "skill.search",
    description: "按关键词检索官方技能，匹配名称、标题、摘要与正文。",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "关键词，例如 ha、esp32、android" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "skill.get",
    description: "读取某个技能的 SKILL.md 完整正文。",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "技能名，例如 novaforge-ha-integration" } },
      required: ["name"],
      additionalProperties: false,
    },
  },
] as const;


async function callTool(name: string, args: Record<string, unknown>) {
  if (name === "skill.list") {
    const skills = await loadSkills();
    return { content: [{ type: "text", text: JSON.stringify({ count: skills.length, skills }, null, 2) }] };
  }
  if (name === "skill.search") {
    const q = String(args.query || "").toLowerCase();
    const skills = await loadSkills();
    const hits = [];
    for (const s of skills) {
      const md = (await readSkill(s.name)).toLowerCase();
      if (s.name.includes(q) || s.title.toLowerCase().includes(q) || md.includes(q)) hits.push(s);
    }
    return { content: [{ type: "text", text: JSON.stringify({ query: q, count: hits.length, skills: hits }, null, 2) }] };
  }
  if (name === "skill.get") {
    const n = String(args.name || "");
    const md = await readSkill(n);
    if (!md) throw new Error("skill not found: " + n);
    return { content: [{ type: "text", text: md }] };
  }
  throw new Error("unknown tool: " + name);
}
type Rpc = { jsonrpc?: string; id?: number | string | null; method?: string; params?: Record<string, unknown> };

function ok(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}
function err(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

async function handleOne(msg: Rpc) {
  const id = msg.id;
  const method = msg.method || "";
  if (method === "initialize") {
    return ok(id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } },
      serverInfo: { name: "novaforge-mcp-remote", version: "0.3.0" },
      instructions: "NovaForge 远程 MCP：只读技能库与文档入口，托管在服务器上，客户端无需本地安装。",
    });
  }
  if (method === "ping") return ok(id, {});
  if (method === "tools/list") return ok(id, { tools: TOOLS });
  if (method === "tools/call") {
    const p = msg.params || {};
    try {
      const result = await callTool(String(p.name || ""), (p.arguments || {}) as Record<string, unknown>);
      return ok(id, result);
    } catch (e) {
      return err(id, -32603, String((e as Error).message || e));
    }
  }
  if (method === "resources/list") {
    const skills = await loadSkills();
    return ok(id, {
      resources: skills.map((s) => ({ uri: s.path, name: s.name, title: s.title, mimeType: "text/markdown" })),
    });
  }
  if (method === "resources/read") {
    const uri = String((msg.params || {}).uri || "");
    const name = uri.replace(/^skill:\/\//, "").replace(/\/SKILL\.md$/, "");
    const md = await readSkill(name);
    if (!md) return err(id, -32602, "resource not found: " + uri);
    return ok(id, { contents: [{ uri, mimeType: "text/markdown", text: md }] });
  }
  if (method === "prompts/list") return ok(id, { prompts: [] });
  if (method.startsWith("notifications/")) return null;
  return err(id, -32601, "method not found: " + method);
}

async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (url.pathname === "/healthz") {
    return new Response(JSON.stringify({ ok: true, service: "novaforge-mcp-remote" }), {
      headers: { "content-type": "application/json", ...CORS },
    });
  }
  if (url.pathname !== "/mcp") {
    return new Response("NovaForge MCP remote endpoint: POST /mcp", { status: 404, headers: CORS });
  }
  if (req.method === "GET") {
    // 简单 SSE 握手，便于只支持 SSE 探测的客户端
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(": novaforge-mcp-remote\n\n"));
      },
      cancel() {},
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache", ...CORS },
    });
  }
  if (req.method !== "POST") return new Response("method not allowed", { status: 405, headers: CORS });

  let payload: unknown;
  try {
    payload = await req.json();
  } catch (_) {
    return new Response(JSON.stringify(err(null, -32700, "parse error")), {
      status: 400,
      headers: { "content-type": "application/json", ...CORS },
    });
  }
  const msgs = Array.isArray(payload) ? payload as Rpc[] : [payload as Rpc];
  const out = [];
  for (const m of msgs) {
    const r = await handleOne(m);
    if (r) out.push(r);
  }
  if (out.length === 0) return new Response(null, { status: 202, headers: CORS });
  const body = Array.isArray(payload) ? out : out[0];
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", ...CORS },
  });
}

export default {
  fetch: handler,
};
