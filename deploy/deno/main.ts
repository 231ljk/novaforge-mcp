// NovaForge MCP 远程服务端（Deno Deploy / 任意 Deno 运行时）
// 只读服务：技能库与资源由服务器托管，客户端不下载任何文件。
// 端点：POST /mcp （JSON-RPC 2.0），GET /healthz

const REPO = "231ljk/novaforge-mcp";
const BRANCH = "main";
const RAW = "https://raw.githubusercontent.com/" + REPO + "/" + BRANCH + "/skills/";

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, authorization, mcp-protocol-version",
  "access-control-allow-methods": "POST, GET, OPTIONS",
};

type SkillMeta = { name: string; title: string; summary: string; tags: string[]; path: string };

let cache: { at: number; skills: SkillMeta[] } = { at: 0, skills: [] };

async function loadSkills(): Promise<SkillMeta[]> {
  if (cache.skills.length > 0 && Date.now() - cache.at < 300000) return cache.skills;
  try {
    const r = await fetch("https://api.github.com/repos/" + REPO + "/contents/skills?ref=" + BRANCH, {
      headers: { "user-agent": "novaforge-mcp-remote" },
    });
    if (r.ok) {
      const list = await r.json() as Array<{ name: string; type: string }>;
      const dirs = list.filter((x) => x.type === "dir").map((x) => x.name);
      const out: SkillMeta[] = [];
      for (const d of dirs) {
        const md = await readSkill(d);
        if (!md) continue;
        out.push(metaFrom(d, md));
      }
      if (out.length > 0) {
        cache = { at: Date.now(), skills: out };
        return out;
      }
    }
  } catch (_) { /* 走兜底 */ }
  return cache.skills;
}

async function readSkill(name: string): Promise<string> {
  if (!/^[a-z0-9-]+$/.test(name)) return "";
  try {
    const r = await fetch(RAW + name + "/SKILL.md", { headers: { "user-agent": "novaforge-mcp-remote" } });
    if (!r.ok) return "";
    return await r.text();
  } catch (_) {
    return "";
  }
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
  {
    name: "docs.list",
    description: "列出开放平台上的接入文档入口（按客户端与接入方式）。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
] as const;

const DOC_ENTRIES = [
  { id: "remote", title: "远程接入（推荐）", url: "https://231ljk.github.io/NovaForge-Studio/mcp.html#quickstart", note: "客户端只填 URL，不下载任何文件" },
  { id: "clients", title: "客户端逐项配置", url: "https://231ljk.github.io/NovaForge-Studio/mcp.html#clients", note: "Claude Code / Cursor / VS Code / ChatGPT / 豆包等" },
  { id: "tools", title: "工具清单", url: "https://231ljk.github.io/NovaForge-Studio/mcp.html#tools", note: "12 个工具的入参与用途" },
  { id: "skills", title: "官方技能库", url: "https://231ljk.github.io/NovaForge-Studio/skills.html", note: "7 个官方 SKILL.md" },
  { id: "selfhost", title: "本地自托管（开发用）", url: "https://github.com/231ljk/novaforge-mcp", note: "只有改服务端代码时才需要" },
];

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
  if (name === "docs.list") {
    return { content: [{ type: "text", text: JSON.stringify({ docs: DOC_ENTRIES }, null, 2) }] };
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

Deno.serve(async (req: Request) => {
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
});