#!/usr/bin/env python3
"""Append expressions, generate any missing audio, and bump the app cache.

Examples
--------
python3 scripts/add_expression.py --file today.json
python3 scripts/add_expression.py --english "See you tomorrow." --korean "내일 봐요."
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import study_data


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--english", help="English sentence to add")
    parser.add_argument("--korean", help="Korean meaning")
    parser.add_argument("--example", default="", help="Optional extra English example")
    parser.add_argument("--notes", default="", help="Optional Korean note")
    parser.add_argument("--id", default="", help="Optional id. Lowercase letters, numbers, hyphens.")
    parser.add_argument("--added", default="", help="Date added, YYYY-MM-DD. Defaults to today.")
    parser.add_argument("--level", type=int, default=None, help="Optional difficulty from 1 to 5")
    parser.add_argument("--tags", default="", help="Optional comma-separated tags")
    parser.add_argument("--file", type=Path, help="JSON object, list, or {expressions: [...]}")
    parser.add_argument("--data", type=Path, default=study_data.DATA_PATH)
    parser.add_argument("--audio-dir", type=Path, default=study_data.AUDIO_DIR)
    parser.add_argument("--sw", type=Path, default=study_data.SW_PATH)
    parser.add_argument("--voice", default=None)
    parser.add_argument("--no-audio", action="store_true", help="only update JSON")
    parser.add_argument("--no-bump", action="store_true", help="do not change the service worker cache version")
    return parser.parse_args()


def collect_items(args: argparse.Namespace) -> list[dict]:
    items: list[dict] = []
    if args.file:
        items.extend(study_data.read_new_items(args.file))
    if args.english or args.korean or args.id:
        if not args.english or not args.korean:
            raise study_data.DataError("pass both --english and --korean")
        item = {
            "english": args.english,
            "korean": args.korean,
            "example": args.example,
            "notes": args.notes,
        }
        if args.id:
            item["id"] = args.id
        if args.added:
            item["added"] = args.added
        if args.level is not None:
            item["level"] = args.level
        if args.tags.strip():
            item["tags"] = [part.strip() for part in args.tags.split(",") if part.strip()]
        items.append(item)
    if not items:
        raise study_data.DataError("pass --file today.json, or --english and --korean")
    return items


def main() -> int:
    args = parse_args()
    try:
        raw_items = collect_items(args)
        data = study_data.load_data(args.data)
        added = study_data.append_expressions(data, raw_items)
        study_data.save_data(args.data, data)
    except (OSError, study_data.DataError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    for item in added:
        print(f"added {item['id']}: {item['english']}")

    written: list[str] = []
    errors: list[str] = []
    if not args.no_audio:
        from generate_audio import VOICE, generate_missing

        voice = args.voice or VOICE
        written, errors, _removed = asyncio.run(
            generate_missing(data["expressions"], args.audio_dir, voice)
        )

    if not args.no_bump and args.sw.is_file() and (added or written):
        version = study_data.bump_cache_file(args.sw)
        print(f"cache version {version}")

    if errors:
        print(
            "Expressions were saved, but audio failed. Run python3 scripts/generate_audio.py again.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
