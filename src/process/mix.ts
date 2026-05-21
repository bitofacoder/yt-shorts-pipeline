import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PATHS, inputDir } from "../lib/paths.js";
import { FFMPEG } from "../lib/ffmpeg.js";
import type { Script } from "./script.js";
import { buildSfxLayer } from "./sfx.js";
import { buildMusicLayer } from "./music.js";

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: "inherit" });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exit ${code}`))));
    p.on("error", reject);
  });
}

const FONT_PATH = "/System/Library/Fonts/Supplemental/Arial Black.ttf";
const CAPTION_FONT_SIZE_VO = 72;
const CAPTION_FONT_SIZE_DIALOG = 64;
// Position the caption block just above the Chinese subtitle strip (which sits ~82–95% from top on 1080x1920).
// Anchoring to the bottom keeps captions clear of the faces in the upper-mid frame.
const CAPTION_Y_EXPR = "h-text_h-400";
const WATERMARK = process.env.CHANNEL_WATERMARK || "";
const FFPROBE_CANDIDATES = [
  FFMPEG.replace(/ffmpeg$/, "ffprobe"),
  "/opt/homebrew/bin/ffprobe",
  "/usr/local/bin/ffprobe",
  "ffprobe",
];

function probeDimensions(videoPath: string): { w: number; h: number } {
  for (const probe of FFPROBE_CANDIDATES) {
    try {
      const out = execFileSync(probe, [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height",
        "-of", "csv=p=0",
        videoPath,
      ]).toString().trim();
      const [w, h] = out.split(",").map(Number);
      if (w && h) return { w, h };
    } catch {
      // try next
    }
  }
  return { w: 0, h: 0 };
}

function escapeDrawText(s: string): string {
  return s
    .replace(/\\/g, "\\\\\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "’")
    .replace(/%/g, "\\%")
    .replace(/,/g, "\\,");
}

const MAX_LINES_PER_CUE = 1;
const MIN_CHUNK_DUR_S = 0.85;

function wrapToLines(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > maxChars) {
      if (cur) lines.push(cur.trim());
      cur = w;
    } else {
      cur = (cur + " " + w).trim();
    }
  }
  if (cur) lines.push(cur.trim());
  return lines;
}

function chunkWrapped(lines: string[], maxLines = MAX_LINES_PER_CUE): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < lines.length; i += maxLines) {
    chunks.push(lines.slice(i, i + maxLines));
  }
  return chunks;
}

function styleForLine(line: { kind?: string; speaker?: string }): { color: string; fontsize: number; wrapVO: boolean; wrapChars: number } {
  if (line.kind === "dialog") {
    const color = line.speaker === "B" ? "#00E0FF" : "yellow";
    return { color, fontsize: CAPTION_FONT_SIZE_DIALOG, wrapVO: false, wrapChars: 24 };
  }
  return { color: "white", fontsize: CAPTION_FONT_SIZE_VO, wrapVO: true, wrapChars: 22 };
}

function buildCaptionFilters(script: Script): string {
  const filters: string[] = [];
  for (const l of script.lines) {
    const styling = styleForLine(l);
    const displayText = styling.wrapVO ? `(${l.text})` : l.text;
    const wrappedLines = wrapToLines(displayText, styling.wrapChars);
    const chunks = chunkWrapped(wrappedLines);
    const totalDur = l.end_s - l.start_s;
    const slice = totalDur / chunks.length;
    let cursor = l.start_s;
    chunks.forEach((chunk, idx) => {
      const isLast = idx === chunks.length - 1;
      // Each chunk shares the cue duration equally; min visible time MIN_CHUNK_DUR_S
      let chunkEnd = isLast ? l.end_s : cursor + Math.max(slice, MIN_CHUNK_DUR_S);
      if (chunkEnd > l.end_s) chunkEnd = l.end_s;
      // `between()` is inclusive on both ends — leave a 1-frame gap so chunks don't stack at the seam
      const displayEnd = isLast ? chunkEnd : Math.max(cursor + 0.01, chunkEnd - 0.04);
      const text = escapeDrawText(chunk.join("\n"));
      filters.push(
        [
          `drawtext=fontfile=${FONT_PATH}`,
          `text=${text}`,
          `fontsize=${styling.fontsize}`,
          `fontcolor=${styling.color}`,
          `line_spacing=12`,
          `borderw=6`,
          `bordercolor=black`,
          `box=0`,
          `boxborderw=0`,
          `x=(w-text_w)/2`,
          `y=${CAPTION_Y_EXPR}`,
          `enable=between(t\\,${cursor.toFixed(3)}\\,${displayEnd.toFixed(3)})`,
        ].join(":"),
      );
      cursor = chunkEnd;
    });
  }
  return filters.join(",");
}

function buildWatermarkFilter(): string {
  if (!WATERMARK) return "";
  const text = escapeDrawText(WATERMARK);
  return [
    `drawtext=fontfile=${FONT_PATH}`,
    `text=${text}`,
    `fontsize=28`,
    `fontcolor=white@0.55`,
    `borderw=2`,
    `bordercolor=black@0.55`,
    `x=w-tw-30`,
    `y=h-th-90`,
  ].join(":");
}

function buildChineseBlurChain(srcW: number, srcH: number): string {
  // Patch over the Chinese subtitle drift zone (Douyin/Bilibili subs sit ~77–100% in 9:16 source).
  // Combine clean Gaussian blur with brightness/contrast reduction so the chars
  // don't ghost through. Looks like a darkened-blurred band, not a smeared mess.
  const stripY = Math.round(srcH * 0.77);
  const stripH = srcH - stripY;
  return (
    `[v0]split=2[orig][to_blur];` +
    `[to_blur]crop=${srcW}:${stripH}:0:${stripY},` +
    `gblur=sigma=22,eq=brightness=-0.18:contrast=0.65:saturation=0.85[blurred];` +
    `[orig][blurred]overlay=0:${stripY}[v1]`
  );
}

export async function mixSingle(args: {
  id: string;
  videoPath: string;
  narrationPath: string;
  srtPath: string;
  title: string;
  maxDurationSec: number;
  alignedScript: Script;
  cropX?: number;
  fit?: "cover" | "contain";
}): Promise<string> {
  const out = path.join(PATHS.outputs, `${args.id}.mp4`);
  const stage = inputDir(args.id);
  const videoOnly = path.join(stage, "video_styled.mp4");
  const dur = Math.min(args.maxDurationSec, 58);

  const captions = buildCaptionFilters(args.alignedScript);
  const watermark = buildWatermarkFilter();
  const fit = args.fit ?? "cover";
  const cropX = Math.max(-100, Math.min(100, args.cropX ?? 0));
  const cropOffsetPx = Math.round(54 + (cropX / 100) * 54);
  const dims = probeDimensions(args.videoPath);
  const isVertical = dims.w > 0 && dims.h > 0 && Math.abs(dims.w / dims.h - 9 / 16) < 0.05;
  const isInpainted = /source_inpainted\.mp4$/.test(args.videoPath);
  if (isInpainted) {
    console.log("  [mix] source already inpainted — skipping Chinese blur step");
  }

  const delogoFilters = (args.alignedScript.delogo ?? []).map(
    (r) => `delogo=x=${r.x}:y=${r.y}:w=${r.w}:h=${r.h}:show=0`
  ).join(",");
  const preFilters = delogoFilters ? `${delogoFilters},` : "";

  // Branch on aspect ratio:
  // - 9:16 source → upscale to 1080x1920, blur the Chinese subtitle strip on the source first
  // - non-9:16 source → centered fit with EQUAL blurred backdrop top + bottom (Pinterest-style),
  //   no Chinese blur (those are a Douyin-vertical-only artifact)
  let videoStage: string;
  if (isVertical) {
    // 9:16: scale + captions + watermark. Chinese subs stay visible — English
    // captions sit in the center-vertical safe zone, well above the Chinese strip.
    const finalSteps = [`scale=1080:1920`, captions, watermark].filter(Boolean).join(",");
    videoStage = `[0:v]${preFilters}${finalSteps}[vout]`;
  } else {
    // Two streams from the source: fg (centered, original aspect) + bg (cover-cropped to 1080x1920 then heavily blurred).
    // bg fills the canvas, fg overlays in the center. Equal top+bottom (or left+right) blurred fill by definition.
    const fgScale = `scale=1080:1920:force_original_aspect_ratio=decrease`;
    const bgScale = `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=30:4,eq=brightness=-0.06`;
    const overlayStep = `overlay=(W-w)/2:(H-h)/2`;
    const finalSteps = [captions, watermark].filter(Boolean).join(",");
    const tail = finalSteps ? `,${finalSteps}` : "";
    videoStage =
      `[0:v]${preFilters}split=2[bgSrc][fgSrc];` +
      `[bgSrc]${bgScale}[bg];` +
      `[fgSrc]${fgScale}[fg];` +
      `[bg][fg]${overlayStep}${tail}[vout]`;
  }
  const filterComplex = videoStage;

  await run(FFMPEG, [
    "-y",
    "-t", String(dur),
    "-i", args.videoPath,
    "-filter_complex", filterComplex,
    "-map", "[vout]",
    "-an",
    "-c:v", "libx264",
    "-preset", "medium",
    "-crf", "20",
    "-r", "30",
    "-t", String(dur),
    videoOnly,
  ]);

  const sfxPath = await buildSfxLayer(args.alignedScript, stage, dur);
  const musicPath = await buildMusicLayer(args.id, stage, dur);

  const inputs: string[] = [
    "-i", videoOnly,
    "-i", args.videoPath,
    "-i", args.narrationPath,
    "-i", sfxPath,
  ];
  let filter =
    "[1:a]volume=0.30[a0];" +
    "[2:a]volume=1.4,acompressor=threshold=-18dB:ratio=3:attack=5:release=80,apad[a1];" +
    "[3:a]volume=0.35[a2];";
  let labels = "[a0][a1][a2]";
  let count = 3;

  if (musicPath) {
    inputs.push("-i", musicPath);
    filter += "[4:a]volume=0.08[a3];";
    labels += "[a3]";
    count = 4;
  }

  filter += `${labels}amix=inputs=${count}:duration=longest:dropout_transition=0:normalize=0[aout]`;

  await run(FFMPEG, [
    "-y",
    ...inputs,
    "-filter_complex",
    filter,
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
    String(dur),
    out,
  ]);

  fs.appendFileSync(
    PATHS.historyJsonl,
    JSON.stringify({ id: args.id, processedAt: new Date().toISOString(), output: out }) + "\n",
  );
  return out;
}
