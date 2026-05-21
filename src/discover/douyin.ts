import { ApifyClient } from "apify-client";
import { ENV, type Candidate } from "../lib/env.js";

const ACTOR_ID = "epctex/douyin-scraper";

export async function fetchDouyin(limit = 50): Promise<Candidate[]> {
  if (!ENV.APIFY_TOKEN) {
    console.warn("[douyin] APIFY_TOKEN missing; skipping");
    return [];
  }
  const client = new ApifyClient({ token: ENV.APIFY_TOKEN });
  try {
    const run = await client.actor(ACTOR_ID).call(
      {
        startUrls: [{ url: "https://www.douyin.com/hot" }],
        maxItems: limit,
        proxy: { useApifyProxy: true },
      },
      { waitSecs: 300 },
    );
    const { items } = await client.dataset(run.defaultDatasetId).listItems();
    return items
      .map((it: any): Candidate | null => {
        const id = it.aweme_id ?? it.id ?? it.videoId;
        const durMs = it.duration ?? it.video?.duration ?? 0;
        const durSec = durMs > 1000 ? Math.round(durMs / 1000) : durMs;
        if (!id || durSec < 20 || durSec > 120) return null;
        return {
          id: `douyin_${id}`,
          platform: "douyin",
          url: it.share_url ?? `https://www.douyin.com/video/${id}`,
          title: it.desc ?? it.title ?? "",
          cover: it.cover ?? it.video?.cover ?? "",
          durationSec: durSec,
          views: it.statistics?.play_count ?? it.playCount ?? 0,
          likes: it.statistics?.digg_count ?? it.diggCount ?? 0,
          publishedAt: it.create_time
            ? new Date(it.create_time * 1000).toISOString()
            : new Date().toISOString(),
        };
      })
      .filter((x): x is Candidate => x !== null);
  } catch (e) {
    console.warn(`[douyin] actor failed: ${(e as Error).message}`);
    return [];
  }
}
