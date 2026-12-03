import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const config = {
  api: { responseLimit: false },
};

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

  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const headers: Record<string, string> = { accept: "*/*" };
    const range = req.headers.range;
    const ifRange = req.headers["if-range"];
    if (typeof range === "string") headers.range = range;
    if (typeof ifRange === "string") headers["if-range"] = ifRange;

    const upstream = await fetch(
      `${base}/api/stream?provider=${encodeURIComponent(provider)}&id=${encodeURIComponent(id)}&index=${index}&season=${season}&episode=${episode}`,
      { headers, signal: controller.signal }
    );

    res.statusCode = upstream.status;
    for (const name of [
      "content-type",
      "content-length",
      "content-range",
      "accept-ranges",
      "etag",
      "last-modified",
      "cache-control",
    ]) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    res.setHeader("x-content-type-options", "nosniff");

    if (!upstream.body) {
      return res.end();
    }

    await pipeline(Readable.fromWeb(upstream.body as any), res);
  } catch (error) {
    if (controller.signal.aborted || res.destroyed) return;
    console.error("MovieBox stream proxy failed:", error instanceof Error ? error.message : "unknown error");
    if (!res.headersSent) {
      res.status(502).json({ ok: false, message: "The video stream could not be delivered. Please try again." });
    } else {
      res.destroy(error instanceof Error ? error : undefined);
    }
  }
}
