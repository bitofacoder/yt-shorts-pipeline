import ffmpegStatic from "ffmpeg-static";

if (!ffmpegStatic) {
  throw new Error("ffmpeg-static did not resolve a binary path");
}

export const FFMPEG: string = ffmpegStatic;
