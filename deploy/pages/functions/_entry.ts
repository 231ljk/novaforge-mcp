import core from "./_core";
export default { fetch: (req: Request, env: any) => (core as any).fetch(req, env) };
