#!/usr/bin/env python3
"""Expressive TTS via Microsoft Edge using SSML mstts:express-as.

Usage: tts_emote.py <voice> <output_path> <style> <rate> <text...>
Example: tts_emote.py en-US-AriaNeural out.mp3 excited +6% "Watch this go wrong fast."
"""
import asyncio
import html
import sys
from edge_tts import Communicate


async def synthesize(voice: str, output: str, style: str, rate: str, text: str) -> None:
    safe_text = html.escape(text)
    ssml = (
        '<speak version="1.0" '
        'xmlns="http://www.w3.org/2001/10/synthesis" '
        'xmlns:mstts="https://www.w3.org/2001/mstts" '
        'xml:lang="en-US">'
        f'<voice name="{voice}">'
        f'<mstts:express-as style="{style}" styledegree="2">'
        f'<prosody rate="{rate}">{safe_text}</prosody>'
        '</mstts:express-as>'
        '</voice>'
        '</speak>'
    )
    tts = Communicate(ssml, voice)
    await tts.save(output)


def main() -> None:
    if len(sys.argv) < 6:
        print("usage: tts_emote.py <voice> <output> <style> <rate> <text...>", file=sys.stderr)
        sys.exit(2)
    voice = sys.argv[1]
    output = sys.argv[2]
    style = sys.argv[3]
    rate = sys.argv[4]
    text = " ".join(sys.argv[5:])
    asyncio.run(synthesize(voice, output, style, rate, text))


if __name__ == "__main__":
    main()
