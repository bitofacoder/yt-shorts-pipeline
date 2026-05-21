import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { FFMPEG } from "../lib/ffmpeg.js";
import { PATHS } from "../lib/paths.js";
import type { Script, ScriptLine } from "./script.js";

const SFX_REAL_DIR = path.join(PATHS.root, "assets", "sfx", "real");

// Flip to true to re-enable SFX cues. Disabled because the layer was distracting
// against VO + dialog captions on short clips. The sample library + picker stays
// intact — only the cue list is short-circuited to silence.
const SFX_ENABLED = false;

// Per-sample volume — real samples vary wildly in loudness. These are tuned
// against a -16 LUFS target so SFX sits under VO without being lost.
const SAMPLE_VOL: Record<string, number> = {
  laugh_giggle: 0.85,
  laugh_male: 0.9,
  laugh_female: 0.6,
  laugh_evil: 1.0,
  trombone: 0.7,
  piano_fail: 0.75,
  boing: 0.9,
  splat: 0.95,
  clown_horn: 0.85,
  whistle_fall: 0.8,
  squeak: 0.95,
  kiss: 0.95,
  drumroll: 0.55,
  drumroll_tense: 0.45,
  heartbeat: 0.85,
  dazzle: 0.85,
  magic_chime: 0.55,
  ding_achieve: 0.7,
  success: 0.65,
  phone_ring: 0.55,
  boom_impact: 0.7,
  whoosh: 0.65,
  sparkle_whoosh: 0.7,
  negative_tone: 0.85,
};

function samplePath(name: string): string {
  return path.join(SFX_REAL_DIR, `${name}.mp3`);
}

// Keyword → SFX. First match wins; multiple SFX can fire per scene by walking
// the list and collecting up to MAX_PER_SCENE.
type Rule = { match: RegExp; sfx: string; offsetSec?: number };

const KEYWORD_RULES: Rule[] = [
  // Phone / calling
  { match: /\b(hello\??|phone|ring(ing)?|call(ing)?)\b/i, sfx: "phone_ring" },
  // Magic / reveals
  { match: /\b(magic|trick|secret|reveal|abracadabra|presto)\b/i, sfx: "magic_chime" },
  { match: /\b(watch|here'?s|see this|wait for it)\b/i, sfx: "drumroll" },
  // Negative / fail / awkward
  { match: /\b(no idea|clueless|doesn'?t know|has no clue|dead serious)\b/i, sfx: "trombone" },
  { match: /\b(wrong|fail|nope|never|can'?t|won'?t)\b/i, sfx: "piano_fail" },
  { match: /\b(evil|sneaky|mean|prank|gotcha|fooled|tricked)\b/i, sfx: "laugh_evil" },
  // Reactions / dialogue cues
  { match: /\b(what|huh|wait|hold on|oh)\b/i, sfx: "squeak" },
  { match: /\b(yes|got it|okay|alright)\b/i, sfx: "ding_achieve" },
  { match: /\b(kiss|love|romantic|sweet)\b/i, sfx: "kiss" },
  // Physical / cartoon
  { match: /\b(fall(ing|s)?|drop|crash|down)\b/i, sfx: "whistle_fall" },
  { match: /\b(bounce|jump|spring|boing)\b/i, sfx: "boing" },
  { match: /\b(splat|smash|hit)\b/i, sfx: "splat" },
  // Mood
  { match: /\b(laugh|hilarious|funny|joke)\b/i, sfx: "laugh_giggle" },
];

const STYLE_RULES: Record<string, string> = {
  shouting: "boom_impact",
  excited: "dazzle",
  whispering: "magic_chime",
  angry: "negative_tone",
  terrified: "heartbeat",
  cheerful: "ding_achieve",
  hopeful: "sparkle_whoosh",
  sad: "trombone",
  friendly: "ding_achieve",
};

// Hook (first VO line) gets a riser-style sting.
const HOOK_SFX = "drumroll_tense";
// Every scene boundary gets a soft transition swoosh.
const TRANSITION_SFX = "whoosh";

const MAX_SFX_PER_LINE = 2;
const TRANSITION_OFFSET = -0.18; // whoosh starts before scene boundary
const REACTION_OFFSET = 0.35;    // reaction sting fires ~third into the line

function pickForLine(line: ScriptLine, idx: number): { sfx: string; atOffset: number }[] {
  const picks: { sfx: string; atOffset: number }[] = [];
  const dur = Math.max(0.5, line.end_s - line.start_s);

  // Every scene gets a whoosh transition (except first — first uses hook sting).
  if (idx === 0) {
    picks.push({ sfx: HOOK_SFX, atOffset: 0 });
  } else {
    picks.push({ sfx: TRANSITION_SFX, atOffset: TRANSITION_OFFSET });
  }

  // Keyword match on the line text — first match wins, fires mid-line.
  const text = line.text || "";
  for (const rule of KEYWORD_RULES) {
    if (rule.match.test(text)) {
      picks.push({ sfx: rule.sfx, atOffset: Math.min(REACTION_OFFSET, dur * 0.45) });
      break;
    }
  }

  // If we didn't match a keyword, fall back to style-driven SFX.
  if (picks.length < 2 && line.style && STYLE_RULES[line.style]) {
    picks.push({ sfx: STYLE_RULES[line.style], atOffset: Math.min(REACTION_OFFSET, dur * 0.45) });
  }

  return picks.slice(0, MAX_SFX_PER_LINE);
}

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "inherit"] });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exit ${code}`))));
    p.on("error", reject);
  });
}

export async function buildSfxLayer(
  alignedScript: Script,
  outDir: string,
  totalSec: number,
): Promise<string> {
  const outPath = path.join(outDir, "sfx_layer.wav");

  type Item = { path: string; atSec: number; vol: number; name: string };
  const items: Item[] = [];

  if (!SFX_ENABLED) {
    console.log("  [sfx] disabled — emitting silence");
    await run(FFMPEG, [
      "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
      "-t", totalSec.toFixed(3), outPath,
    ]);
    return outPath;
  }

  for (let i = 0; i < alignedScript.lines.length; i++) {
    const line = alignedScript.lines[i];
    const picks = pickForLine(line, i);
    for (const pick of picks) {
      const p = samplePath(pick.sfx);
      if (!fs.existsSync(p)) {
        console.warn(`  [sfx] missing sample: ${pick.sfx} — skipping`);
        continue;
      }
      const atSec = Math.max(0, Math.min(totalSec - 0.1, line.start_s + pick.atOffset));
      items.push({
        path: p,
        atSec,
        vol: SAMPLE_VOL[pick.sfx] ?? 0.7,
        name: pick.sfx,
      });
    }
  }

  console.log(`  [sfx] ${items.length} cues: ${items.map((it) => `${it.name}@${it.atSec.toFixed(1)}s`).join(", ")}`);

  if (!items.length) {
    await run(FFMPEG, [
      "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
      "-t", totalSec.toFixed(3), outPath,
    ]);
    return outPath;
  }

  const inputs = items.flatMap((it) => ["-i", it.path]);
  const filterParts = items.map((it, i) => {
    const ms = Math.max(0, Math.round(it.atSec * 1000));
    return `[${i}:a]volume=${it.vol.toFixed(2)},aformat=channel_layouts=stereo:sample_rates=44100,adelay=${ms}|${ms}[s${i}]`;
  });
  const labels = items.map((_, i) => `[s${i}]`).join("");
  const filterComplex = [
    ...filterParts,
    `${labels}amix=inputs=${items.length}:normalize=0:duration=longest[mixed]`,
    `[mixed]apad=whole_dur=${totalSec.toFixed(3)}[out]`,
  ].join(";");

  await run(FFMPEG, [
    "-y", ...inputs,
    "-filter_complex", filterComplex,
    "-map", "[out]",
    "-t", totalSec.toFixed(3),
    "-ar", "44100", "-ac", "2",
    outPath,
  ]);
  return outPath;
}
