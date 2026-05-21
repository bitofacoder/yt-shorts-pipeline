import { ApifyClient } from "apify-client";
import { ENV, type Candidate } from "../lib/env.js";

const ACTOR_ID = "epctex/kuaishou-scraper";

export async function fetchKuaishou(limit = 50): Promise<Candidate[]> {
  if (!ENV.APIFY_TOKEN) {
    console.warn("[kuaishou] APIFY_TOKEN missing; skipping");
    return [];
  }
  const client = new ApifyClient({ token: ENV.APIFY_TOKEN });
  try {
    const run = await client.actor(ACTOR_ID).call(
      {
        startUrls: [{ url: "https://www.kuaishou.com/brilliant" }],
        maxItems: limit,
        proxy: { useApifyProxy: true },
      },
      { waitSecs: 300 },
    );
    const { items } = await client.dataset(run.defaultDatasetId).listItems();
    return items
      .map((it: any): Candidate | null => {
        const id = it.photoId ?? it.id;
        const durMs = it.duration ?? 0;
        const durSec = durMs > 1000 ? Math.round(durMs / 1000) : durMs;
        if (!id || durSec < 20 || durSec > 120) return null;
        return {
          id: `kuai_${id}`,
          platform: "kuaishou",
          url: it.shareUrl ?? `https://www.kuaishou.com/short-video/${id}`,
          title: it.caption ?? it.title ?? "",
          cover: it.coverUrl ?? it.cover ?? "",
          durationSec: durSec,
          views: it.viewCount ?? it.playCount ?? 0,
          likes: it.likeCount ?? 0,
          publishedAt: it.timestamp
            ? new Date(it.timestamp).toISOString()
            : new Date().toISOString(),
        };
      })
      .filter((x): x is Candidate => x !== null);
  } catch (e) {
    console.warn(`[kuaishou] actor failed: ${(e as Error).message}`);
    return [];
  }
}
