# yt-shorts-pipeline (free version)

Clone the Brain Boost playbook: trending Chinese variety/prank clips → English subs + AI voiceover → 1080×1920 YouTube Short. **$0/month, no subscriptions.**

## One-time setup (already done on this machine)

```bash
brew install yt-dlp ffmpeg
pip install -U openai-whisper edge-tts
cd ~/Projects/yt-shorts-pipeline && npm install
```

## Daily workflow (3 commands + 1 slash command)

### 1. Get today's candidates

```bash
cd ~/Projects/yt-shorts-pipeline
npm run discover
```

This pulls trending Bilibili clips and writes [`queue/today.md`](queue/today.md).

### 2. Pick clips

Open `queue/today.md`. For each clip you want, change `[ ]` to `[x]`. Save.

### 3. Process them

```bash
npm run process
```

The pipeline downloads the clip, transcribes it, then **pauses** and tells you something like:

```
PAUSED — need a script.
Switch to Claude Code and run:  /write-shorts-script bili_BV19GRQBqEZM
```

### 4. Write the script (in Claude Code)

In your Claude Code window in this folder, type:

```
/write-shorts-script bili_BV19GRQBqEZM
```

(replace with the actual id the terminal shows). Claude reads the transcript, writes the script, saves it. The terminal pipeline picks it up automatically and finishes the video in ~30 seconds.

### 5. Upload

Finished MP4 is at `outputs/<id>.mp4`. Drag it into YouTube Studio, set as Short, upload.

## What each tool does (so you know what's happening)

| Step | Tool | Cost |
|---|---|---|
| Find trending clips | Bilibili public API | free |
| Download video | yt-dlp | free |
| Transcribe + translate Chinese → English | local Whisper | free |
| Write narration script | you, via `/write-shorts-script` slash command | free |
| AI voiceover | edge-tts (Microsoft neural voices) | free, no key |
| Crop + sub + mix + render | ffmpeg | free |

## Tuning later (optional)

- Different voice: edit `EDGE_TTS_VOICE` in `.env`. Try `en-US-AriaNeural` (female), `en-GB-RyanNeural` (British), `en-US-AndrewMultilingualNeural` (newer model). Full list: `edge-tts --list-voices`.
- Better Chinese transcription: set `WHISPER_MODEL=medium` (slower, more accurate).
- Add Douyin + Kuaishou later: get an Apify token, set `APIFY_TOKEN` in `.env` and re-add the Apify deps. Bilibili-only is fine to start.
- Hero videos with premium voice: when you want top quality on a 1-of-the-week pick, swap `tts.ts` to ElevenLabs for that one and use your 10K free credits.

## YPP monetization

To pass YouTube Partner Program review with reupload content you need transformation. The pipeline already does: voiceover ≥70% of timeline, English burned-in subs, title card, ducked source audio. That's a strong baseline. For extra safety, use compilation mode (group 2–3 clips under the same `group:` label in `queue/today.md`) regularly, and DM the top source creators on Bilibili once you have hits.
