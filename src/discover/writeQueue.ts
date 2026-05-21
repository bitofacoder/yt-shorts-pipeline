import fs from "node:fs";
import { PATHS } from "../lib/paths.js";
import type { ScoredCandidate } from "../lib/env.js";

function loadHistoryIds(): Set<string> {
  if (!fs.existsSync(PATHS.historyJsonl)) return new Set();
  const ids = new Set<string>();
  for (const line of fs.readFileSync(PATHS.historyJsonl, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      ids.add(JSON.parse(line).id);
    } catch {}
  }
  return ids;
}

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return `${n}`;
}

export function writeQueue(scored: ScoredCandidate[], topN = 15): string {
  const seen = loadHistoryIds();
  const fresh = scored.filter((c) => !seen.has(c.id)).slice(0, topN);

  const today = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# Today's Queue — ${today}`,
    "",
    `Tick \`[x]\` next to entries you want to process. Optionally edit \`mode:\` (\`single\` or \`compilation\`) and \`title:\`.`,
    "",
    `For compilation mode: group 3 ticked entries by giving them the same \`group:\` label (e.g. \`group: A\`).`,
    "",
    "---",
    "",
  ];

  for (const c of fresh) {
    lines.push(
      `- [ ] **id:** \`${c.id}\` | **mode:** ${c.suggestedMode} | **group:** _none_ | **title:** ${c.suggestedTitle}`,
      `  ![cover](${c.cover})`,
      `  \`score ${c.score}\` · ${fmtNum(c.views)} views · ${fmtNum(c.likes)} likes · ${c.durationSec}s · ${c.platform}`,
      `  source: ${c.url}`,
      `  > hook: ${c.suggestedHook}`,
      `  > raw: ${c.title.replace(/\n/g, " ").slice(0, 140)}`,
      "",
    );
  }

  fs.mkdirSync(PATHS.queue, { recursive: true });
  fs.writeFileSync(PATHS.todayMd, lines.join("\n"));
  return PATHS.todayMd;
}

export type QueueEntry = {
  id: string;
  mode: "single" | "compilation";
  group: string | null;
  title: string;
  url: string;
  approved: boolean;
  cropX: number;
  fit: "cover" | "contain";
};

export function parseQueue(): QueueEntry[] {
  if (!fs.existsSync(PATHS.todayMd)) return [];
  const text = fs.readFileSync(PATHS.todayMd, "utf8");
  const out: QueueEntry[] = [];
  const blocks = text.split(/\n(?=- \[)/);
  for (const block of blocks) {
    const m = block.match(
      /- \[(.)\] \*\*id:\*\* `([^`]+)` \| \*\*mode:\*\* (\w+) \| \*\*group:\*\* ([^|]+?) \| \*\*title:\*\* (.+)/,
    );
    if (!m) continue;
    const urlMatch = block.match(/source: (\S+)/);
    const cropXMatch = block.match(/cropX:\s*(-?\d+)/);
    const fitMatch = block.match(/fit:\s*(cover|contain)/);
    out.push({
      id: m[2].trim(),
      mode: (m[3].trim() as "single" | "compilation") || "single",
      group: m[4].trim() === "_none_" ? null : m[4].trim(),
      title: m[5].trim(),
      url: urlMatch ? urlMatch[1] : "",
      approved: m[1] === "x" || m[1] === "X",
      cropX: cropXMatch ? Number(cropXMatch[1]) : 0,
      fit: (fitMatch?.[1] as "cover" | "contain") ?? "cover",
    });
  }
  return out;
}
