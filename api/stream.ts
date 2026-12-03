export default async function handler(req: any, res: any) {
  const provider = typeof req.query.provider === "string" ? req.query.provider.trim() : "";
  const id = typeof req.query.id === "string" ? req.query.id.trim() : "";
  const rawIndex = Number(req.query.index);
  const index = Number.isInteger(rawIndex) ? rawIndex : -1;
  const season = Number(req.query.season ?? 0);
  const episode = Number(req.query.episode ?? 0);

  if (
    !provider ||
    !id ||
    id.length > 512 ||
    index < 0 ||
    index > 500 ||
    !Number.isInteger(season) ||
    !Number.isInteger(episode) ||
    season < 0 ||
    season > 1000 ||
    episode < 0 ||
    episode > 10000 ||
    ((season === 0) !== (episode === 0))
  ) {
    return res.status(400).json({ ok: false, message: "A valid provider, media ID, release index and matching season/episode are required." });
  }

  const base = process.env.MOVIEBOX_ENGINE_URL?.replace(/\/$/, "");
  if (!base) return res.status(503).json({ ok: false, message: "The MovieBox engine is not connected." });

  const target = new URL("/api/stream", base);
  target.searchParams.set("provider", provider);
  target.searchParams.set("id", id);
  target.searchParams.set("index", String(index));
  target.searchParams.set("season", String(season));
  target.searchParams.set("episode", String(episode));

  // Keep large media bytes off the Vercel function. The browser follows this
  // same-method redirect and sends its Range request directly to the engine.
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Location", target.toString());
  return res.status(307).end();
}
