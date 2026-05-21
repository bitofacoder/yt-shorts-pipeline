import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PATHS, inputDir } from "../lib/paths.js";
import { FFMPEG } from "../lib/ffmpeg.js";

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: "inherit" });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exit ${code}`))));
    p.on("error", reject);
  });
}

const SUB_STYLE_PAIRS = [
  "FontName=Arial",
  "FontSize=20",
  "PrimaryColour=&H00FFFFFF",
  "OutlineColour=&H00000000",
  "BackColour=&H80000000",
  "BorderStyle=4",
  "Outline=1",
  "Shadow=0",
  "MarginV=120",
  "Alignment=2",
  "Bold=1",
];

function escapeForFilter(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

async function normalizeClip(src: string, dst: string, maxSec: number): Promise<number> {
  await run(FFMPEG, [
    "-y",
    "-t",
    String(maxSec),
    "-i",
    src,
    "-vf",
    "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30",
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    "22",
    "-c:a",
    "aac",
    "-ar",
    "44100",
    "-ac",
    "2",
    "-t",
    String(maxSec),
    dst,
  ]);
  return maxSec;
}

function mergeSrts(srts: { srt: string; offsetSec: number }[]): string {
  let counter = 1;
  const out: string[] = [];
  for (const { srt, offsetSec } of srts) {
    const blocks = srt.split(/\n\n+/).filter((b) => b.trim());
    for (const b of blocks) {
      const lines = b.split("\n");
      if (lines.length < 3) continue;
      const time = lines[1];
      const m = time.match(/(\d+):(\d+):(\d+)[.,](\d+)\s*-->\s*(\d+):(\d+):(\d+)[.,](\d+)/);
      if (!m) continue;
      const toSec = (h: string, mm: string, s: string, ms: string) =>
        Number(h) * 3600 + Number(mm) * 60 + Number(s) + Number(ms) / 1000;
      const start = toSec(m[1], m[2], m[3], m[4]) + offsetSec;
      const end = toSec(m[5], m[6], m[7], m[8]) + offsetSec;
      const fmt = (s: number) => {
        const h = Math.floor(s / 3600);
        const mi = Math.floor((s % 3600) / 60);
        const se = Math.floor(s % 60);
        const ms = Math.round((s - Math.floor(s)) * 1000);
        return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}:${String(se).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
      };
      out.push(`${counter++}\n${fmt(start)} --> ${fmt(end)}\n${lines.slice(2).join("\n")}\n`);
    }
  }
  return out.join("\n");
}

export async function mixCompilation(args: {
  groupId: string;
  clips: { id: string; videoPath: string; srtPath: string; maxSec: number }[];
  narrationPath: string;
  title: string;
}): Promise<string> {
  const stageDir = inputDir(`comp_${args.groupId}`);
  const normalized: string[] = [];
  const srtPieces: { srt: string; offsetSec: number }[] = [];
  let offset = 0;

  for (const c of args.clips) {
    const norm = path.join(stageDir, `${c.id}_norm.mp4`);
    await normalizeClip(c.videoPath, norm, c.maxSec);
    normalized.push(norm);
    srtPieces.push({ srt: fs.readFileSync(c.srtPath, "utf8"), offsetSec: offset });
    offset += c.maxSec;
  }
  const totalDur = Math.min(58, offset);

  const concatList = path.join(stageDir, "concat.txt");
  fs.writeFileSync(concatList, normalized.map((p) => `file '${p}'`).join("\n"));
  const stitched = path.join(stageDir, "stitched.mp4");
  await run(FFMPEG, [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    concatList,
    "-c",
    "copy",
    stitched,
  ]);

  const mergedSrt = path.join(stageDir, "merged.srt");
  fs.writeFileSync(mergedSrt, mergeSrts(srtPieces));

  const videoOnly = path.join(stageDir, "video_styled.mp4");
  const safeTitle = args.title.replace(/['":\\]/g, "");
  const styleEscaped = SUB_STYLE_PAIRS.join("\\,");
  const subPath = escapeForFilter(mergedSrt);

  const vf =
    `subtitles=${subPath}:force_style=${styleEscaped},` +
    `drawtext=text=${safeTitle}:fontcolor=white:fontsize=72:bordercolor=black:borderw=4:x=(w-text_w)/2:y=180:enable=lt(t\\,1.8)`;

  await run(FFMPEG, [
    "-y",
    "-t",
    String(totalDur),
    "-i",
    stitched,
    "-vf",
    vf,
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "20",
    "-r",
    "30",
    "-t",
    String(totalDur),
    videoOnly,
  ]);

  const out = path.join(PATHS.outputs, `compilation_${args.groupId}.mp4`);
  await run(FFMPEG, [
    "-y",
    "-i",
    videoOnly,
    "-i",
    stitched,
    "-i",
    args.narrationPath,
    "-filter_complex",
    "[1:a]volume=0.08[a0];[2:a]volume=1.4,acompressor=threshold=-18dB:ratio=3:attack=5:release=80[a1];[a0][a1]amix=inputs=2:duration=shortest:dropout_transition=0:normalize=0[aout]",
    "-map",
    "0:v",
    "-map",
    "[aout]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    "-t",
    String(totalDur),
    out,
  ]);

  for (const c of args.clips) {
    fs.appendFileSync(
      PATHS.historyJsonl,
      JSON.stringify({
        id: c.id,
        processedAt: new Date().toISOString(),
        output: out,
        compilationGroup: args.groupId,
      }) + "\n",
    );
  }
  return out;
}
