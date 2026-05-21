import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { Script, ScriptLine } from "./script.js";
import { FFMPEG } from "../lib/ffmpeg.js";

const DEFAULT_VOICE = "en-US-AndrewMultilingualNeural";
const DEFAULT_RATE = "+4%";
const DEFAULT_PITCH = "+5Hz";

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "inherit"] });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exit ${code}`))));
    p.on("error", reject);
  });
}

function runCapture(cmd: string, args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    let stderr = "";
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    p.stderr.on("data", (d) => (stderr += d.toString()));
    p.on("exit", (code) => resolve({ code: code ?? -1, stderr }));
    p.on("error", reject);
  });
}

async function durationOf(file: string): Promise<number> {
  const { stderr } = await runCapture(FFMPEG, ["-i", file, "-f", "null", "-"]);
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) throw new Error(`could not parse duration of ${file}`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

const STYLE_TO_RATE: Record<string, string> = {
  excited: "+6%",
  shouting: "+8%",
  cheerful: "+4%",
  friendly: "+2%",
  hopeful: "+3%",
  whispering: "-6%",
  sad: "-8%",
  terrified: "+5%",
  angry: "+5%",
};

function decorateForStyle(text: string, style?: string): string {
  if (!style) return text;
  switch (style) {
    case "shouting":
      return text.toUpperCase().replace(/\.$/, "!");
    case "excited":
      return text.replace(/\.$/, "!");
    case "whispering":
      return text.replace(/\.$/, "...");
    case "terrified":
      return text.replace(/\.$/, "?!");
    case "angry":
      return text.replace(/\.$/, "!!");
    default:
      return text;
  }
}

async function ttsOne(
  text: string,
  outPath: string,
  voice: string,
  rate: string,
  pitch: string,
): Promise<void> {
  const rawPath = outPath.replace(/\.mp3$/, ".raw.mp3");
  await run("edge-tts", [
    "--voice",
    voice,
    "--rate",
    rate,
    "--pitch",
    pitch,
    "--text",
    text,
    "--write-media",
    rawPath,
  ]);
  await run(FFMPEG, [
    "-y",
    "-i",
    rawPath,
    "-af",
    "silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB:detection=peak,areverse,silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB:detection=peak,areverse",
    "-acodec",
    "libmp3lame",
    "-q:a",
    "2",
    outPath,
  ]);
  fs.unlinkSync(rawPath);
}

async function makeSilence(seconds: number, outPath: string): Promise<void> {
  await run(FFMPEG, [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=44100:cl=stereo",
    "-t",
    seconds.toFixed(3),
    "-q:a",
    "9",
    "-acodec",
    "libmp3lame",
    outPath,
  ]);
}

async function speedUpTo(
  inPath: string,
  outPath: string,
  maxSec: number,
  currentSec: number,
): Promise<void> {
  const ratio = Math.max(1.0, currentSec / maxSec);
  const capped = Math.min(ratio, 1.5);
  await run(FFMPEG, [
    "-y",
    "-i",
    inPath,
    "-filter:a",
    `atempo=${capped.toFixed(3)}`,
    "-acodec",
    "libmp3lame",
    "-q:a",
    "2",
    outPath,
  ]);
}

export async function generateNarration(
  script: Script,
  outDir: string,
): Promise<{ wavPath: string; alignedScript: Script }> {
  const voice = script.voice ?? process.env.EDGE_TTS_VOICE ?? DEFAULT_VOICE;
  const defaultRate = process.env.EDGE_TTS_RATE ?? DEFAULT_RATE;
  const pitch = process.env.EDGE_TTS_PITCH ?? DEFAULT_PITCH;
  const partsDir = path.join(outDir, "tts_parts");
  fs.mkdirSync(partsDir, { recursive: true });

  const aligned: ScriptLine[] = [];
  const segments: string[] = [];
  let cursor = 0;

  for (let i = 0; i < script.lines.length; i++) {
    const line = script.lines[i];
    const nextStart =
      i + 1 < script.lines.length ? script.lines[i + 1].start_s : line.end_s + 1;
    const window = Math.max(0.5, nextStart - line.start_s - 0.05);

    if (line.start_s > cursor + 0.02) {
      const silPath = path.join(partsDir, `pre_${String(i).padStart(3, "0")}.mp3`);
      await makeSilence(line.start_s - cursor, silPath);
      segments.push(silPath);
      cursor = line.start_s;
    }

    let segmentDur: number;
    if (line.kind === "dialog") {
      const silDur = Math.max(0.5, line.end_s - line.start_s);
      const silPath = path.join(partsDir, `dlg_${String(i).padStart(3, "0")}.mp3`);
      await makeSilence(silDur, silPath);
      segments.push(silPath);
      segmentDur = silDur;
      console.log(`  [tts] line ${i + 1} kind=dialog → ${silDur.toFixed(2)}s silence (caption only)`);
    } else {
      const speechRaw = path.join(partsDir, `${String(i).padStart(3, "0")}.mp3`);
      const styleRate = (line.style && STYLE_TO_RATE[line.style]) || defaultRate;
      const decorated = decorateForStyle(line.text, line.style);
      await ttsOne(decorated, speechRaw, voice, styleRate, pitch);
      let speechFinal = speechRaw;
      let speechDur = await durationOf(speechRaw);
      if (speechDur > window) {
        const stretched = path.join(partsDir, `${String(i).padStart(3, "0")}_fit.mp3`);
        await speedUpTo(speechRaw, stretched, window, speechDur);
        speechFinal = stretched;
        const newDur = await durationOf(stretched);
        console.log(
          `  [tts] line ${i + 1} overflowed (${speechDur.toFixed(2)}s>${window.toFixed(2)}s) — sped up to ${newDur.toFixed(2)}s`,
        );
        speechDur = newDur;
      }
      segments.push(speechFinal);
      segmentDur = speechDur;
    }

    aligned.push({
      start_s: line.start_s,
      end_s: line.start_s + segmentDur,
      text: line.text,
      style: line.style,
      kind: line.kind,
      speaker: line.speaker,
    });
    cursor = line.start_s + segmentDur;
  }

  const concatList = path.join(partsDir, "list.txt");
  fs.writeFileSync(concatList, segments.map((p) => `file '${p}'`).join("\n"));
  const finalWav = path.join(outDir, "narration.wav");
  await run(FFMPEG, [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    concatList,
    "-ar",
    "44100",
    "-ac",
    "2",
    finalWav,
  ]);

  const alignedScript: Script = { lines: aligned, total_seconds: cursor, delogo: script.delogo };
  fs.writeFileSync(path.join(outDir, "script.aligned.json"), JSON.stringify(alignedScript, null, 2));
  return { wavPath: finalWav, alignedScript };
}
