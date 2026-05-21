import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { inputDir } from "../lib/paths.js";
import { FFMPEG } from "../lib/ffmpeg.js";

const SCENE_THRESHOLD = 0.25;
const MIN_SCENE_DURATION_S = 1.5;
const FALLBACK_NUM_FRAMES = 8;

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "inherit"] });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exit ${code}`))));
    p.on("error", reject);
  });
}

function runCapture(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    let stderr = "";
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    p.stderr.on("data", (d) => (stderr += d.toString()));
    p.on("exit", () => resolve(stderr));
    p.on("error", reject);
  });
}

export type FrameInfo = { path: string; tSec: number; sceneStart: number; sceneEnd: number };

async function detectSceneCuts(videoPath: string): Promise<number[]> {
  const stderr = await runCapture(FFMPEG, [
    "-i",
    videoPath,
    "-filter:v",
    `select='gt(scene,${SCENE_THRESHOLD})',showinfo`,
    "-f",
    "null",
    "-",
  ]);
  const cuts: number[] = [];
  const re = /pts_time:([\d.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stderr)) !== null) {
    const t = Number(m[1]);
    if (!cuts.length || t - cuts[cuts.length - 1] >= MIN_SCENE_DURATION_S) cuts.push(t);
  }
  return cuts;
}

function buildScenes(cuts: number[], duration: number): { start: number; end: number }[] {
  const boundaries = [0, ...cuts, duration].filter((t, i, a) => i === 0 || t - a[i - 1] >= MIN_SCENE_DURATION_S);
  const scenes: { start: number; end: number }[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    scenes.push({ start: boundaries[i], end: boundaries[i + 1] });
  }
  return scenes;
}

function fallbackEvenScenes(duration: number): { start: number; end: number }[] {
  const segment = duration / FALLBACK_NUM_FRAMES;
  const out: { start: number; end: number }[] = [];
  for (let i = 0; i < FALLBACK_NUM_FRAMES; i++) {
    out.push({ start: i * segment, end: (i + 1) * segment });
  }
  return out;
}

export async function extractFrames(
  id: string,
  videoPath: string,
  durationSec: number,
): Promise<FrameInfo[]> {
  const framesDir = path.join(inputDir(id), "frames");
  fs.mkdirSync(framesDir, { recursive: true });

  const cuts = await detectSceneCuts(videoPath);
  let scenes = buildScenes(cuts, durationSec);
  if (scenes.length < 3 || scenes.length > 14) {
    console.log(`  [frames] scene detect gave ${scenes.length} scenes — falling back to even split`);
    scenes = fallbackEvenScenes(durationSec);
  } else {
    console.log(`  [frames] detected ${scenes.length} scene${scenes.length === 1 ? "" : "s"}`);
  }

  const out: FrameInfo[] = [];
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const t = s.start + Math.min(0.5, (s.end - s.start) / 2);
    const p = path.join(framesDir, `frame_${String(i + 1).padStart(2, "0")}.jpg`);
    await run(FFMPEG, [
      "-y",
      "-ss",
      t.toFixed(3),
      "-i",
      videoPath,
      "-frames:v",
      "1",
      "-vf",
      "scale=720:1280:force_original_aspect_ratio=decrease",
      "-q:v",
      "4",
      p,
    ]);
    out.push({
      path: p,
      tSec: Number(t.toFixed(2)),
      sceneStart: Number(s.start.toFixed(2)),
      sceneEnd: Number(s.end.toFixed(2)),
    });
  }
  fs.writeFileSync(path.join(framesDir, "timing.json"), JSON.stringify(out, null, 2));
  return out;
}
