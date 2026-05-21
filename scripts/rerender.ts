import fs from "node:fs";
import path from "node:path";
import { generateNarration } from "../src/process/tts.js";
import { mixSingle } from "../src/process/mix.js";
import { inputDir } from "../src/lib/paths.js";

async function main() {
  const id = process.argv[2];
  if (!id) {
    console.error("usage: tsx scripts/rerender.ts <id>");
    process.exit(1);
  }
  const dir = inputDir(id);
  const scriptPath = path.join(dir, "script.json");
  const inpaintedPath = path.join(dir, "source_inpainted.mp4");
  const sourcePath = path.join(dir, "source.mp4");
  const videoPath = fs.existsSync(inpaintedPath) ? inpaintedPath : sourcePath;
  if (videoPath === inpaintedPath) {
    console.log(`[rerender] using inpainted source: ${inpaintedPath}`);
  }
  const srtPath = path.join(dir, "source.srt");
  if (!fs.existsSync(scriptPath)) throw new Error(`missing ${scriptPath}`);
  const script = JSON.parse(fs.readFileSync(scriptPath, "utf8"));
  console.log(`[rerender] ${id} — regenerating narration with new TTS settings`);
  const { wavPath, alignedScript } = await generateNarration(script, dir);
  const fitArg = process.argv.find((a) => a.startsWith("--fit="));
  const fit = (fitArg?.split("=")[1] as "cover" | "contain" | undefined);
  const out = await mixSingle({
    id,
    videoPath,
    narrationPath: wavPath,
    srtPath,
    title: id,
    maxDurationSec: script.total_seconds ?? 58,
    alignedScript,
    fit,
  });
  console.log(`✓ ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
