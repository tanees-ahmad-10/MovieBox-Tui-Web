export default async function handler(_req: any, res: any) {
  const base = process.env.MOVIEBOX_ENGINE_URL?.replace(/\/$/, "");
  if (!base) {
    return res.status(503).json({ ok: false, app: "moviebox-tui-web", engine: "not_configured" });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(base + "/health", {
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) {
      return res.status(502).json({ ok: false, app: "moviebox-tui-web", engine: "unhealthy", engine_status: response.status });
    }
    return res.status(200).json({
      ok: true,
      app: "moviebox-tui-web",
      version: "0.1.0",
      engine: "connected",
      engine_service: body.service,
    });
  } catch {
    return res.status(502).json({ ok: false, app: "moviebox-tui-web", engine: "unreachable" });
  } finally {
    clearTimeout(timeout);
  }
}
