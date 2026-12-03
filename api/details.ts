export default async function handler(req: any, res: any) {
  const provider = typeof req.query.provider === "string" ? req.query.provider.trim() : "";
  const id = typeof req.query.id === "string" ? req.query.id.trim() : "";
  if (!provider || !id || id.length > 512) {
    return res.status(400).json({ ok: false, message: "A valid provider and media ID are required." });
  }
  const base = process.env.MOVIEBOX_ENGINE_URL?.replace(/\/$/, "");
  if (!base) return res.status(503).json({ ok: false, message: "The MovieBox engine is not connected." });
  try {
    const upstream = await fetch(`${base}/api/details?provider=${encodeURIComponent(provider)}&id=${encodeURIComponent(id)}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(25000)
    });
    const body = await upstream.json();
    return res.status(upstream.status).json(body);
  } catch (error) {
    console.error("MovieBox details request failed:", error instanceof Error ? error.message : "unknown error");
    return res.status(502).json({ ok: false, message: "Could not retrieve media details. Please try again." });
  }
}
