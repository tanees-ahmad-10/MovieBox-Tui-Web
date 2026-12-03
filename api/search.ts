export default async function handler(req: any, res: any) {
  const raw = Array.isArray(req.query.q) ? req.query.q[0] : req.query.q;
  const q = typeof raw === "string" ? raw.trim() : "";
  if (!q) return res.status(400).json({ ok: false, message: "Enter a title to search." });
  if (q.length > 120) return res.status(400).json({ ok: false, message: "Search query is too long." });

  const base = process.env.MOVIEBOX_ENGINE_URL?.replace(/\/$/, "");
  if (!base) return res.status(503).json({
    ok: false,
    message: "The MovieBox engine has not been deployed or connected yet."
  });

  const pageRaw = Array.isArray(req.query.page) ? req.query.page[0] : req.query.page;
  const page = Math.max(1, Math.min(100, Number(pageRaw) || 1));
  try {
    const upstream = await fetch(`${base}/api/search?q=${encodeURIComponent(q)}&page=${page}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(25000)
    });
    const body = await upstream.json();
    return res.status(upstream.status).json(body);
  } catch (error) {
    console.error("MovieBox engine request failed:", error instanceof Error ? error.message : "unknown error");
    return res.status(502).json({ ok: false, message: "Could not reach the MovieBox engine. Please try again." });
  }
}
