import fs from "node:fs";
import path from "node:path";
import { fetch } from "undici";
import { ApifyClient } from "apify-client";
import { ENV, type Candidate } from "../src/lib/env.js";
import { PATHS, ensureDirs, inputDir } from "../src/lib/paths.js";

const BILIBILI_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
  Referer: "https://www.bilibili.com/",
};

function detectPlatform(url: string): "bilibili" | "douyin" | "kuaishou" | "tiktok" | null {
  if (/bilibili\.com|b23\.tv/i.test(url)) return "bilibili";
  if (/douyin\.com|iesdouyin\.com|v\.douyin\.com/i.test(url)) return "douyin";
  if (/kuaishou\.com|kwai\.com/i.test(url)) return "kuaishou";
  if (/tiktok\.com|vm\.tiktok\.com/i.test(url)) return "tiktok";
  return null;
}

async function fetchBilibili(url: string): Promise<Candidate> {
  const m = url.match(/\/video\/(BV[a-zA-Z0-9]+)/);
  if (!m) throw new Error(`Could not extract BV id from ${url}`);
  const bvid = m[1];
  const apiUrl = `https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`;
  const r = await fetch(apiUrl, { headers: BILIBILI_HEADERS });
  if (!r.ok) throw new Error(`bilibili api ${r.status}`);
  const j = (await r.json()) as any;
  if (j.code !== 0) throw new Error(`bilibili api code ${j.code}: ${j.message}`);
  const v = j.data;
  return {
    id: `bili_${v.bvid}`,
    platform: "bilibili",
    url: `https://www.bilibili.com/video/${v.bvid}`,
    title: v.title,
    cover: v.pic.startsWith("http") ? v.pic : `https:${v.pic}`,
    durationSec: v.duration,
    views: v.stat.view,
    likes: v.stat.like,
    publishedAt: new Date(v.pubdate * 1000).toISOString(),
  };
}

async function fetchViaApify(
  actorId: string,
  input: Record<string, unknown>,
  mapItem: (it: any) => Candidate | null,
): Promise<Candidate> {
  if (!ENV.APIFY_TOKEN) {
    throw new Error("APIFY_TOKEN missing in .env — required for non-Bilibili URLs");
  }
  const client = new ApifyClient({ token: ENV.APIFY_TOKEN });
  const run = await client.actor(actorId).call(input, { waitSecs: 300 });
  const { items } = await client.dataset(run.defaultDatasetId).listItems();
  if (!items.length) throw new Error(`${actorId} returned no items`);
  const mapped = mapItem(items[0]);
  if (!mapped) throw new Error(`${actorId} item did not map to candidate`);
  return mapped;
}

async function fetchDouyin(url: string): Promise<Candidate> {
  if (!ENV.APIFY_TOKEN) throw new Error("APIFY_TOKEN missing in .env");
  const client = new ApifyClient({ token: ENV.APIFY_TOKEN });
  const run = await client
    .actor("zen-studio/douyin-video-scraper")
    .call({ videoUrls: [url], shouldDownloadVideos: true }, { waitSecs: 300 });
  const { items } = await client.dataset(run.defaultDatasetId).listItems();
  if (!items.length) throw new Error("Douyin actor returned no items");
  const it = items[0] as any;
  const id = it.id ?? it.aweme_id ?? it.videoId;
  if (!id) throw new Error("Douyin item missing id");
  const durMs = it.videoMeta?.duration ?? it.duration ?? 0;
  const durSec = durMs > 1000 ? Math.round(durMs / 1000) : durMs;
  const stats = it.statistics ?? {};

  const videoFile = it.videoFile;
  if (videoFile?.sourceUrl || videoFile?.kvUrl) {
    const dir = inputDir(`douyin_${id}`);
    const dest = path.join(dir, "source.mp4");
    console.log(`[add] downloading MP4...`);
    let r = videoFile.sourceUrl
      ? await fetch(videoFile.sourceUrl).catch(() => null)
      : null;
    if (!r || !r.ok) {
      const kvWithToken = `${videoFile.kvUrl}?token=${ENV.APIFY_TOKEN}`;
      r = await fetch(kvWithToken);
    }
    if (!r || !r.ok) throw new Error(`MP4 fetch ${r?.status ?? "no response"}`);
    const buf = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(dest, buf);
    console.log(`[add] saved ${dest} (${(buf.length / 1024 / 1024).toFixed(1)} MB)`);
  } else {
    console.warn("[add] WARNING: actor did not return videoFile — yt-dlp will likely fail on Douyin");
  }

  return {
    id: `douyin_${id}`,
    platform: "douyin",
    url: it.url ?? it.shareUrl ?? `https://www.douyin.com/video/${id}`,
    title: it.text ?? it.caption ?? it.previewTitle ?? "",
    cover: it.coverFile ?? it.cover ?? "",
    durationSec: durSec,
    views: stats.playCount ?? stats.diggCount ?? 0,
    likes: stats.diggCount ?? 0,
    publishedAt: it.createTime
      ? new Date(it.createTime * 1000).toISOString()
      : new Date().toISOString(),
  };
}

async function fetchKuaishou(url: string): Promise<Candidate> {
  return fetchViaApify(
    "natanielsantos/kuaishou-scraper",
    { videoUrls: [url] },
    (it: any): Candidate | null => {
      const id = it.photoId ?? it.id;
      if (!id) return null;
      const durMs = it.duration ?? 0;
      const durSec = durMs > 1000 ? Math.round(durMs / 1000) : durMs;
      return {
        id: `kuai_${id}`,
        platform: "kuaishou",
        url: it.shareUrl ?? url,
        title: it.caption ?? it.title ?? "",
        cover: it.coverUrl ?? it.cover ?? "",
        durationSec: durSec,
        views: it.viewCount ?? it.playCount ?? 0,
        likes: it.likeCount ?? 0,
        publishedAt: it.timestamp
          ? new Date(it.timestamp).toISOString()
          : new Date().toISOString(),
      };
    },
  );
}

async function fetchTikTok(url: string): Promise<Candidate> {
  return fetchViaApify(
    "clockworks/free-tiktok-scraper",
    { postURLs: [url], resultsPerPage: 1 },
    (it: any): Candidate | null => {
      const id = it.id ?? it.videoId ?? it.itemId;
      if (!id) return null;
      const durSec = Math.round(it.videoMeta?.duration ?? it.duration ?? 0);
      return {
        id: `tiktok_${id}`,
        platform: "tiktok",
        url: it.webVideoUrl ?? url,
        title: it.text ?? it.desc ?? "",
        cover: it.videoMeta?.coverUrl ?? it.covers?.[0] ?? "",
        durationSec: durSec,
        views: it.playCount ?? 0,
        likes: it.diggCount ?? 0,
        publishedAt:
          it.createTimeISO ??
          (it.createTime
            ? new Date(it.createTime * 1000).toISOString()
            : new Date().toISOString()),
      };
    },
  );
}

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return `${n}`;
}

function appendToQueue(c: Candidate, title: string, cropX: number, fit: "cover" | "contain"): void {
  ensureDirs();
  const today = new Date().toISOString().slice(0, 10);
  const entry = [
    `- [x] **id:** \`${c.id}\` | **mode:** single | **group:** _none_ | **title:** ${title}`,
    `  ![cover](${c.cover})`,
    `  \`score manual\` · ${fmtNum(c.views)} views · ${fmtNum(c.likes)} likes · ${c.durationSec}s · ${c.platform}`,
    `  source: ${c.url}`,
    `  cropX: ${cropX}`,
    `  fit: ${fit}`,
    `  > hook: manually added`,
    `  > raw: ${c.title.replace(/\n/g, " ").slice(0, 140)}`,
    "",
  ].join("\n");

  let existing = "";
  if (fs.existsSync(PATHS.todayMd)) {
    existing = fs.readFileSync(PATHS.todayMd, "utf8");
  } else {
    existing = [
      `# Today's Queue — ${today}`,
      "",
      "Tick `[x]` next to entries you want to process.",
      "",
      "---",
      "",
    ].join("\n");
  }
  fs.writeFileSync(PATHS.todayMd, existing.trimEnd() + "\n\n" + entry);
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.length) {
    console.error("Usage: npm run add <url> [-- --title \"Your Title\"]");
    process.exit(1);
  }
  const url = args[0];
  const titleIdx = args.indexOf("--title");
  const customTitle = titleIdx >= 0 ? args[titleIdx + 1] : null;
  const cropXIdx = args.indexOf("--crop-x");
  const cropX = cropXIdx >= 0 ? Math.max(-100, Math.min(100, Number(args[cropXIdx + 1]) || 0)) : 0;
  const fitIdx = args.indexOf("--fit");
  const fitArg = fitIdx >= 0 ? args[fitIdx + 1] : "cover";
  const fit: "cover" | "contain" = fitArg === "contain" ? "contain" : "cover";

  const platform = detectPlatform(url);
  if (!platform) {
    console.error(`Could not detect platform from URL: ${url}`);
    console.error("Supported: bilibili.com, douyin.com, kuaishou.com, tiktok.com");
    process.exit(1);
  }

  console.log(`[add] platform: ${platform}`);
  console.log(`[add] fetching metadata...`);

  let candidate: Candidate;
  try {
    if (platform === "bilibili") candidate = await fetchBilibili(url);
    else if (platform === "douyin") candidate = await fetchDouyin(url);
    else if (platform === "kuaishou") candidate = await fetchKuaishou(url);
    else if (platform === "tiktok") candidate = await fetchTikTok(url);
    else throw new Error("unreachable");
  } catch (e) {
    console.error(`[add] fetch failed: ${(e as Error).message}`);
    process.exit(1);
  }

  if (candidate.durationSec < 10 || candidate.durationSec > 180) {
    console.warn(
      `[add] WARNING: duration is ${candidate.durationSec}s — pipeline caps at 58s, so long clips will be trimmed`,
    );
  }

  const title = customTitle ?? candidate.title.slice(0, 80) ?? "Untitled";
  appendToQueue(candidate, title, cropX, fit);

  console.log(`[add] ✓ added ${candidate.id}`);
  console.log(`  title: ${title}`);
  console.log(`  ${fmtNum(candidate.views)} views · ${fmtNum(candidate.likes)} likes · ${candidate.durationSec}s`);
  console.log(`\nRun: npm run process`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
