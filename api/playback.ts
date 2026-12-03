export default async function handler(req: any, res: any) {
  const provider = typeof req.query.provider === "string" ? req.query.provider.trim() : "";
  const id = typeof req.query.id === "string" ? req.query.id.trim() : "";
  const index = Math.max(0, Math.min(500, Number(req.query.index) || 0));
  const season = Math.max(0, Math.min(1000, Number(req.query.season) || 0));
  const episode = Math.max(0, Math.min(10000, Number(req.query.episode) || 0));
  if (!provider || !id || id.length > 512 || ((season === 0) !== (episode === 0))) {
    return res.status(400).json({ ok: false, message: "A valid provider, media ID and matching season/episode are required." });
  }
  const base = process.env.MOVIEBOX_ENGINE_URL?.replace(/\/$/, "");
  if (!base) return res.status(503).json({ ok: false, message: "The MovieBox engine is not connected." });
  try {
    const upstream = await fetch(`${base}/api/playback?provider=${encodeURIComponent(provider)}&id=${encodeURIComponent(id)}&index=${index}&season=${season}&episode=${episode}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(55000)
    });
    const body = await upstream.json();
    return res.status(upstream.status).json(body);
  } catch (error) {
    console.error("MovieBox playback resolution failed:", error instanceof Error ? error.message : "unknown error");
    return res.status(502).json({ ok: false, message: "Could not resolve a playback source. Please try again." });
  }
}
