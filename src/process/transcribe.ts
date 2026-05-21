import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ENV } from "../lib/env.js";

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: "inherit" });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exit ${code}`))));
    p.on("error", reject);
  });
}

export async function transcribe(videoPath: string): Promise<{ srt: string; text: string }> {
  const dir = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));
  await run("whisper", [
    videoPath,
    "--model",
    ENV.WHISPER_MODEL,
    "--task",
    "translate",
    "--output_format",
    "srt",
    "--output_dir",
    dir,
    "--language",
    "Chinese",
    "--fp16",
    "False",
    "--verbose",
    "False",
  ]);
  const srtPath = path.join(dir, `${base}.srt`);
  if (!fs.existsSync(srtPath)) throw new Error(`whisper produced no SRT at ${srtPath}`);
  const srt = fs.readFileSync(srtPath, "utf8");
  const text = srt
    .split("\n")
    .filter((l) => l.trim() && !/^\d+$/.test(l) && !/-->/.test(l))
    .join(" ")
    .trim();
  return { srt, text };
}
