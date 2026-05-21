import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { FFMPEG } from "../src/lib/ffmpeg.js";
import { parseQueue, type QueueEntry } from "../src/discover/writeQueue.js";
import { download } from "../src/process/download.js";
import { transcribe } from "../src/process/transcribe.js";
import { generateScript } from "../src/process/script.js";
import { generateNarration } from "../src/process/tts.js";
import { mixSingle } from "../src/process/mix.js";
import { mixCompilation } from "../src/process/compile.js";
import { extractFrames } from "../src/process/frames.js";
import { PATHS, inputDir, ensureDirs } from "../src/lib/paths.js";

function clipDurationFromMeta(metaPath: string, videoPath?: string): number {
  try {
    const m = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    return Math.round(m.duration ?? 60);
  } catch {}
  if (videoPath) {
    try {
      const out = execSync(`"${FFMPEG}" -i "${videoPath}" 2>&1 || true`).toString();
      const m = out.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (m) {
        const sec = Math.round(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
        console.log(`  [probe] source duration: ${sec}s`);
        return sec;
      }
    } catch {}
  }
  return 60;
}

async function processSingle(entry: QueueEntry) {
  console.log(`\n=== single: ${entry.id} — ${entry.title} ===`);
  const { video, meta } = await download(entry.id, entry.url);
  const clipDur = clipDurationFromMeta(meta, video);
  const frames = await extractFrames(entry.id, video, clipDur);
  console.log(`  [frames] extracted ${frames.length} keyframes`);
  const { srt, text } = await transcribe(video);
  const srtPath = path.join(inputDir(entry.id), `source.srt`);
  fs.writeFileSync(srtPath, srt);
  const script = await generateScript({
    id: entry.id,
    outDir: inputDir(entry.id),
    transcript: text || "(no dialogue, visual-only clip)",
    title: entry.title,
    mode: "single",
    clipDurations: [Math.min(clipDur, 58)],
    frames,
  });
  const { wavPath, alignedScript } = await generateNarration(script, inputDir(entry.id));
  const inpaintedPath = path.join(inputDir(entry.id), "source_inpainted.mp4");
  const videoForRender = fs.existsSync(inpaintedPath) ? inpaintedPath : video;
  if (videoForRender === inpaintedPath) {
    console.log(`  [render] using inpainted source: ${inpaintedPath}`);
  }
  const out = await mixSingle({
    id: entry.id,
    videoPath: videoForRender,
    narrationPath: wavPath,
    srtPath,
    title: entry.title,
    maxDurationSec: Math.min(clipDur, 58),
    alignedScript,
    cropX: entry.cropX,
    fit: entry.fit,
  });
  console.log(`✓ ${out}`);
}

async function processCompilation(groupId: string, entries: QueueEntry[]) {
  console.log(`\n=== compilation [${groupId}]: ${entries.length} clips ===`);
  const perClipMax = Math.floor(56 / entries.length);
  const clips: { id: string; videoPath: string; srtPath: string; maxSec: number; transcript: string; frames: { path: string; tSec: number }[] }[] = [];
  for (const e of entries) {
    const { video, meta } = await download(e.id, e.url);
    const clipDur = clipDurationFromMeta(meta, video);
    const frames = await extractFrames(e.id, video, clipDur);
    const { srt, text } = await transcribe(video);
    const srtPath = path.join(inputDir(e.id), "source.srt");
    fs.writeFileSync(srtPath, srt);
    clips.push({ id: e.id, videoPath: video, srtPath, maxSec: perClipMax, transcript: text, frames });
  }
  const sharedTitle = entries[0].title;
  const combinedTranscript = clips
    .map((c, i) => `--- Clip ${i + 1} (${c.id}) ---\n${c.transcript || "(no dialogue)"}`)
    .join("\n\n");
  const stageDir = inputDir(`comp_${groupId}`);
  const script = await generateScript({
    id: `comp_${groupId}`,
    outDir: stageDir,
    transcript: combinedTranscript,
    title: sharedTitle,
    mode: "compilation",
    clipDurations: clips.map((c) => c.maxSec),
    frames: clips.flatMap((c) => c.frames),
  });
  const { wavPath } = await generateNarration(script, stageDir);
  const out = await mixCompilation({
    groupId,
    clips,
    narrationPath: wavPath,
    title: sharedTitle,
  });
  console.log(`✓ ${out}`);
}

async function main() {
  ensureDirs();
  const approved = parseQueue().filter((e) => e.approved);
  if (!approved.length) {
    console.log("No approved entries in queue/today.md. Tick [ ] -> [x] on entries you want, then re-run.");
    return;
  }

  const history = fs.existsSync(PATHS.historyJsonl)
    ? new Set(
        fs
          .readFileSync(PATHS.historyJsonl, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => {
            try {
              return JSON.parse(l).id;
            } catch {
              return "";
            }
          }),
      )
    : new Set<string>();
  const fresh = approved.filter((e) => !history.has(e.id));
  if (fresh.length < approved.length) {
    console.log(`Skipping ${approved.length - fresh.length} already-processed entries.`);
  }

  const groups = new Map<string, QueueEntry[]>();
  const singles: QueueEntry[] = [];
  for (const e of fresh) {
    if (e.mode === "compilation" && e.group) {
      const arr = groups.get(e.group) ?? [];
      arr.push(e);
      groups.set(e.group, arr);
    } else {
      singles.push(e);
    }
  }

  for (const e of singles) {
    try {
      await processSingle(e);
    } catch (err) {
      console.error(`✗ ${e.id}: ${(err as Error).message}`);
    }
  }
  for (const [groupId, entries] of groups) {
    if (entries.length < 2) {
      console.warn(`group ${groupId} has only ${entries.length} clips; need 2-3. Skipping.`);
      continue;
    }
    try {
      await processCompilation(groupId, entries.slice(0, 3));
    } catch (err) {
      console.error(`✗ comp ${groupId}: ${(err as Error).message}`);
    }
  }
  console.log("\nDone. Check outputs/ for finished MP4s.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
