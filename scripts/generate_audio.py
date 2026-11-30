#!/usr/bin/env python3
"""Generate neural MP3s for expressions that do not have matching audio yet.

Uses Microsoft Edge neural voices through the edge-tts package. No API key.
Writes audio/<id>.mp3 and remembers the sentence in audio/sources.json.
A sentence is regenerated only when its file is missing or the English changed.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import study_data

VOICE = "en-US-JennyNeural"
FALLBACK_VOICES = ("en-US-JennyNeural", "en-US-AriaNeural", "en-US-GuyNeural")
MIN_BYTES = 800


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=study_data.DATA_PATH)
    parser.add_argument("--audio-dir", type=Path, default=study_data.AUDIO_DIR)
    parser.add_argument("--sw", type=Path, default=study_data.SW_PATH)
    parser.add_argument("--voice", default=VOICE)
    parser.add_argument("--no-bump", action="store_true", help="do not change the service worker cache version")
    return parser.parse_args()


async def synth(text: str, dest: Path, voices: list[str]) -> str:
    import edge_tts

    last_error: Exception | None = None
    for voice in voices:
        for attempt in range(3):
            try:
                communicate = edge_tts.Communicate(text, voice)
                await communicate.save(str(dest))
                if not dest.is_file() or dest.stat().st_size < MIN_BYTES:
                    raise RuntimeError(f"audio too small ({dest.stat().st_size if dest.is_file() else 0} bytes)")
                with dest.open("rb") as handle:
                    header = handle.read(3)
                if header not in (b"ID3",) and not (header[:1] == b"\xff"):
                    raise RuntimeError("file is not an mp3")
                return voice
            except Exception as exc:  # network or voice errors are retried
                last_error = exc
                if dest.exists():
                    dest.unlink()
                await asyncio.sleep(0.8 + attempt)
    raise RuntimeError(f"could not synthesize audio: {last_error}")


def needs_audio(item: dict, audio_dir: Path, sources: dict) -> bool:
    dest = audio_dir / f"{item['id']}.mp3"
    if not dest.is_file() or dest.stat().st_size < MIN_BYTES:
        return True
    return sources.get(item["id"]) != item["english"]


async def generate_missing(expressions: list[dict], audio_dir: Path, voice: str) -> tuple[list[str], list[str]]:
    audio_dir.mkdir(parents=True, exist_ok=True)
    sources_path = audio_dir / "sources.json"
    sources = study_data.load_sources(sources_path)
    voices = [voice, *[name for name in FALLBACK_VOICES if name != voice]]
    written: list[str] = []
    errors: list[str] = []
    valid_ids = set()

    for item in expressions:
        item_id = str(item["id"])
        valid_ids.add(item_id)
        dest = audio_dir / f"{item_id}.mp3"
        if not needs_audio(item, audio_dir, sources):
            continue
        try:
            used_voice = await synth(item["english"], dest, voices)
            sources[item_id] = item["english"]
            written.append(dest.name)
            print(f"wrote {dest} ({used_voice})")
        except Exception as exc:
            errors.append(f"{item_id}: {exc}")
            print(f"error {item_id}: {exc}", file=sys.stderr)

    removed = []
    for mp3 in audio_dir.glob("*.mp3"):
        if mp3.stem not in valid_ids:
            mp3.unlink()
            removed.append(mp3.name)
            print(f"removed orphan {mp3.name}")
    for stale_id in list(sources):
        if stale_id not in valid_ids:
            sources.pop(stale_id, None)
            removed.append(stale_id)

    if written or removed or study_data.load_sources(sources_path) != sources:
        study_data.save_sources(sources_path, sources)

    return written, errors, removed


def main() -> int:
    args = parse_args()
    data = study_data.load_data(args.data)
    expressions = data["expressions"]
    written, errors, removed = asyncio.run(generate_missing(expressions, args.audio_dir, args.voice))
    if (written or removed) and not args.no_bump and args.sw.is_file():
        version = study_data.bump_cache_file(args.sw)
        print(f"cache version {version}")
    if not written and not removed and not errors:
        print(f"audio up to date ({len(expressions)} files)")
    if errors:
        print(
            "Some audio files failed. Fix the network and run python3 scripts/generate_audio.py again.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
