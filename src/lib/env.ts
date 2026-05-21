import "dotenv/config";

export const ENV = {
  ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY ?? "",
  ELEVENLABS_VOICE_ID: process.env.ELEVENLABS_VOICE_ID ?? "pNInz6obpgDQGcFmaJgB",
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? "",
  APIFY_TOKEN: process.env.APIFY_TOKEN ?? "",
  WHISPER_MODEL: process.env.WHISPER_MODEL ?? "small",
};

export function requireKeys(keys: (keyof typeof ENV)[]) {
  const missing = keys.filter((k) => !ENV[k]);
  if (missing.length) {
    throw new Error(
      `Missing required env vars: ${missing.join(", ")}. Add them to .env (copy from .env.example).`,
    );
  }
}

export type Candidate = {
  id: string;
  platform: "bilibili" | "douyin" | "kuaishou" | "tiktok";
  url: string;
  title: string;
  cover: string;
  durationSec: number;
  views: number;
  likes: number;
  publishedAt: string;
};

export type ScoredCandidate = Candidate & {
  score: number;
  suggestedMode: "single" | "compilation";
  suggestedTitle: string;
  suggestedHook: string;
};
