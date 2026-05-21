import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { FFMPEG } from "../lib/ffmpeg.js";
import { PATHS } from "../lib/paths.js";

const MUSIC_DIR = path.join(PATHS.root, "assets", "music");
const EXT_RE = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "inherit"] });
    p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`${cmd} exit ${c}`))));
    p.on("error", reject);
  });
}

export function listMusicTracks(): string[] {
  if (!fs.existsSync(MUSIC_DIR)) return [];
  return fs
    .readdirSync(MUSIC_DIR)
    .filter((f) => EXT_RE.test(f))
    .map((f) => path.join(MUSIC_DIR, f))
    .sort();
}

function pickTrack(id: string, tracks: string[]): string {
  const hash = crypto.createHash("sha1").update(id).digest();
  return tracks[hash.readUInt32BE(0) % tracks.length];
}

export async function buildMusicLayer(
  id: string,
  outDir: string,
  totalSec: number,
): Promise<string | null> {
  const tracks = listMusicTracks();
  if (tracks.length === 0) return null;

  const track = pickTrack(id, tracks);
  const outPath = path.join(outDir, "music_layer.wav");
  const fadeOutStart = Math.max(0, totalSec - 1.5).toFixed(3);
  await run(FFMPEG, [
    "-y",
    "-stream_loop",
    "-1",
    "-i",
    track,
    "-t",
    totalSec.toFixed(3),
    "-af",
    `afade=t=in:d=0.6,afade=t=out:st=${fadeOutStart}:d=1.5`,
    "-ar",
    "44100",
    "-ac",
    "2",
    outPath,
  ]);
  console.log(`  [music] using ${path.basename(track)}`);
  return outPath;
}
