import type { Candidate, ScoredCandidate } from "../lib/env.js";

const BRAIN_BOOST_TEMPLATES = [
  (k: string) => `${k} Is Hard`,
  (k: string) => `The ${k} Challenge`,
  (k: string) => `How to ${k}`,
  (k: string) => `When ${k} Goes Wrong`,
  (k: string) => `${k} Gone Wrong`,
];

function recencyDecay(publishedAt: string): number {
  const days = (Date.now() - new Date(publishedAt).getTime()) / 86400000;
  if (days < 1) return 1.0;
  if (days < 7) return 0.9;
  if (days < 30) return 0.7;
  if (days < 90) return 0.4;
  return 0.15;
}

function durationFit(sec: number): number {
  if (sec >= 30 && sec <= 90) return 1.0;
  if (sec >= 20 && sec <= 120) return 0.6;
  return 0.2;
}

function suggestTitle(raw: string): string {
  const keyword =
    raw
      .replace(/[#@]\S+/g, "")
      .replace(/[一-鿿]/g, "")
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 2)
      .slice(0, 3)
      .join(" ") || "Prank";
  const fn = BRAIN_BOOST_TEMPLATES[Math.floor(Math.random() * BRAIN_BOOST_TEMPLATES.length)];
  return fn(keyword.charAt(0).toUpperCase() + keyword.slice(1));
}

function suggestHook(c: Candidate): string {
  const verbs = ["watch what happens when", "this is what happens when", "you won't believe what", "the moment when"];
  return `${verbs[Math.floor(Math.random() * verbs.length)]} ${c.platform === "bilibili" ? "they" : "he"} tries this...`;
}

export function rank(cands: Candidate[]): ScoredCandidate[] {
  return cands
    .map((c) => {
      const engagement = c.views > 0 ? Math.min(c.likes / c.views, 0.3) : 0;
      const reach = Math.log10(Math.max(c.views, 100));
      const score = engagement * reach * durationFit(c.durationSec) * recencyDecay(c.publishedAt);
      return {
        ...c,
        score: Number(score.toFixed(3)),
        suggestedMode: c.durationSec < 60 ? "single" : "compilation",
        suggestedTitle: suggestTitle(c.title),
        suggestedHook: suggestHook(c),
      } as ScoredCandidate;
    })
    .sort((a, b) => b.score - a.score);
}
