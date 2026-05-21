import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { inputDir } from "../lib/paths.js";

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: "inherit" });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exit ${code}`))));
    p.on("error", reject);
  });
}

export async function download(id: string, url: string): Promise<{ video: string; meta: string }> {
  const dir = inputDir(id);
  if (fs.existsSync(dir)) {
    const existing = fs
      .readdirSync(dir)
      .find((f) => f.startsWith("source.") && (f.endsWith(".mp4") || f.endsWith(".webm") || f.endsWith(".mkv")));
    if (existing) {
      const meta = fs.readdirSync(dir).find((f) => f.endsWith(".info.json"));
      return {
        video: path.join(dir, existing),
        meta: meta ? path.join(dir, meta) : "",
      };
    }
  }
  const out = path.join(dir, "source.%(ext)s");
  await run("yt-dlp", [
    "-f",
    "bv*[height<=1920]+ba/b[height<=1920]/best",
    "--merge-output-format",
    "mp4",
    "-o",
    out,
    "--write-info-json",
    "--no-warnings",
    url,
  ]);
  const video = fs
    .readdirSync(dir)
    .find((f) => f.startsWith("source.") && (f.endsWith(".mp4") || f.endsWith(".webm") || f.endsWith(".mkv")));
  if (!video) throw new Error(`download produced no video for ${id}`);
  const meta = fs.readdirSync(dir).find((f) => f.endsWith(".info.json"));
  return {
    video: path.join(dir, video),
    meta: meta ? path.join(dir, meta) : "",
  };
}
