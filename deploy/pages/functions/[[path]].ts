// Cloudflare Pages Functions 入口（catch-all）
// 复用 _core.ts 中的 Workers handler，实现同一份逻辑双端部署。
import core from "./_core";

export const onRequest = async (context: any): Promise<Response> => {
  const { request, env } = context;
  return (core as any).fetch(request, env);
};
