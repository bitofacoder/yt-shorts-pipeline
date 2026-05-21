import fs from "node:fs";
import path from "node:path";

export type ScriptLine = {
  start_s: number;
  end_s: number;
  text: string;
  style?: string;
  kind?: "vo" | "dialog";
  speaker?: "A" | "B";
};
export type DelogoRect = { x: number; y: number; w: number; h: number };
export type Script = { lines: ScriptLine[]; total_seconds: number; delogo?: DelogoRect[]; voice?: string };

const POLL_MS = 2000;

export async function generateScript(args: {
  id: string;
  outDir: string;
  transcript: string;
  title: string;
  mode: "single" | "compilation";
  clipDurations: number[];
  frames: { path: string; tSec: number; sceneStart?: number; sceneEnd?: number }[];
}): Promise<Script> {
  const briefPath = path.join(args.outDir, "transcript.txt");
  const scriptPath = path.join(args.outDir, "script.json");

  const totalDur = args.clipDurations.reduce((a, b) => a + b, 0);
  const target = Math.min(58, Math.max(45, totalDur));

  const brief = [
    `# Script brief for ${args.id}`,
    "",
    `Target title: ${args.title}`,
    `Mode: ${args.mode}`,
    `Clip durations (s): ${args.clipDurations.join(", ")}`,
    `Total video length to fill: ${target}s`,
    "",
    "## Keyframes from the actual video (READ THESE, in order)",
    "",
    "Each frame has a TIMESTAMP showing when that scene plays in the video.",
    "Your job: write narration lines whose `start_s` matches the timestamp of the",
    "scene they describe. The TTS will be forced to start each line at start_s,",
    "padding silence as needed. KEEP LINES SHORT so they fit their scene window.",
    "",
    ...args.frames.map((f, i) => {
      const win =
        f.sceneStart !== undefined && f.sceneEnd !== undefined
          ? ` (scene ${f.sceneStart.toFixed(1)}s → ${f.sceneEnd.toFixed(1)}s, ${(f.sceneEnd - f.sceneStart).toFixed(1)}s window)`
          : "";
      return `- Frame ${i + 1} at t=${f.tSec}s${win} — ${f.path}`;
    }),
    "",
    "## Source transcript (Whisper auto-translated from Chinese — often unreliable)",
    "",
    args.transcript || "(no dialogue — rely on the frames)",
    "",
    "## What to do",
    "",
    `Switch to Claude Code and run:  /write-shorts-script ${args.id}`,
    "",
    `The result must be saved to: ${scriptPath}`,
    "",
    "Format:",
    '```json',
    '{',
    '  "lines": [',
    '    {"start_s": 0.0, "end_s": 2.5, "text": "..."},',
    '    {"start_s": 2.5, "end_s": 5.0, "text": "..."}',
    '  ],',
    `  "total_seconds": ${target}`,
    '}',
    '```',
    "",
    "Rules:",
    "- 45–58s total",
    "- ONE line per scene (frame). Some scenes have short windows; respect them.",
    "- Each line's start_s = its scene's sceneStart (NOT the frame's tSec)",
    "- Each line text must fit its scene window (≤ ~2.5 words/sec)",
    "- 4–12 words per line, no line overlap",
    "- Hook in line 1 (covers the first scene)",
    "- Each line can have an optional `style` field for emotion. Pick from: cheerful, excited, friendly, hopeful, sad, angry, terrified, whispering, shouting. Default is excited. Vary it for drama — excited on hook, friendly on observation, terrified on awkward beats, whispering on punchlines, etc.",
    "- Most important: describe what's actually on screen during that scene window",
  ].join("\n");

  fs.writeFileSync(briefPath, brief);

  if (fs.existsSync(scriptPath)) {
    console.log(`  [script] using existing ${scriptPath}`);
  } else {
    console.log("");
    console.log("  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log("  PAUSED — need a script.");
    console.log("");
    console.log("  Switch to Claude Code in this folder and run:");
    console.log(`     /write-shorts-script ${args.id}`);
    console.log("");
    console.log(`  Or read: ${briefPath}`);
    console.log(`  And save your result to: ${scriptPath}`);
    console.log("");
    console.log("  Pipeline will continue automatically once the file appears.");
    console.log("  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log("");
    process.stdout.write("  waiting");
    while (!fs.existsSync(scriptPath)) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      process.stdout.write(".");
    }
    console.log(" got it!");
  }

  const raw = fs.readFileSync(scriptPath, "utf8").trim();
  const jsonStart = raw.indexOf("{");
  const jsonEnd = raw.lastIndexOf("}");
  if (jsonStart < 0 || jsonEnd < 0) throw new Error(`script JSON not parseable in ${scriptPath}`);
  const parsed = JSON.parse(raw.slice(jsonStart, jsonEnd + 1)) as Script;
  if (!parsed.lines?.length) throw new Error("script has no lines");
  return parsed;
}
