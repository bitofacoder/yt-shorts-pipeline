import { fetch } from "undici";
import type { Candidate } from "../lib/env.js";

type BiliPopularItem = {
  bvid: string;
  aid: number;
  title: string;
  pic: string;
  duration: number;
  pubdate: number;
  stat: { view: number; like: number };
  short_link_v2?: string;
};

type BiliPopularResp = {
  code: number;
  data: { list: BiliPopularItem[] };
};

type BiliRegionResp = {
  code: number;
  data: {
    archives?: BiliPopularItem[];
    list?: BiliPopularItem[];
  };
};

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
  Referer: "https://www.bilibili.com/",
};

const RELATIONSHIP_CATEGORIES = [
  { rid: 138, name: "情感" }, // Emotional / relationships
  { rid: 21, name: "日常" }, // Daily life
  { rid: 174, name: "其他" }, // Other lifestyle
];

function mapItem(v: BiliPopularItem): Candidate {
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

async function fetchPopular(limit: number): Promise<Candidate[]> {
  const url = `https://api.bilibili.com/x/web-interface/popular?ps=${limit}&pn=1`;
  const r = await fetch(url, { headers: HEADERS });
  if (!r.ok) throw new Error(`bilibili popular ${r.status}`);
  const j = (await r.json()) as BiliPopularResp;
  if (j.code !== 0) throw new Error(`bilibili popular code ${j.code}`);
  return j.data.list
    .filter((v) => v.duration <= 120 && v.duration >= 20)
    .map(mapItem);
}

async function fetchCategory(rid: number, limit: number): Promise<Candidate[]> {
  const url = `https://api.bilibili.com/x/web-interface/dynamic/region?rid=${rid}&ps=${limit}&pn=1`;
  const r = await fetch(url, { headers: HEADERS });
  if (!r.ok) return [];
  const j = (await r.json()) as BiliRegionResp;
  if (j.code !== 0) return [];
  const items = j.data.archives ?? j.data.list ?? [];
  return items
    .filter((v) => v.duration <= 120 && v.duration >= 20)
    .map(mapItem);
}

export async function fetchBilibili(limit = 50): Promise<Candidate[]> {
  const perSource = Math.ceil(limit / (RELATIONSHIP_CATEGORIES.length + 1));
  const all = await Promise.all([
    fetchPopular(perSource).catch(() => []),
    ...RELATIONSHIP_CATEGORIES.map((c) => fetchCategory(c.rid, perSource)),
  ]);
  const seen = new Set<string>();
  const merged: Candidate[] = [];
  for (const list of all) {
    for (const c of list) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      merged.push(c);
    }
  }
  return merged;
}
