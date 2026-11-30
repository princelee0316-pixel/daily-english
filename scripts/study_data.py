"""Load, validate, and append expression data. Shared by the daily scripts."""

from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_PATH = ROOT / "data" / "expressions.json"
AUDIO_DIR = ROOT / "audio"
SW_PATH = ROOT / "sw.js"
SOURCES_PATH = AUDIO_DIR / "sources.json"

KEY_ORDER = ("id", "english", "korean", "example", "notes", "added", "level", "tags")
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
VERSION_RE = re.compile(r'(const VERSION = ")(\d+)(")')
HANGUL_RE = re.compile(r"[가-힣]")
LATIN_RE = re.compile(r"[A-Za-z]")


class DataError(ValueError):
    """The expression file or a new item is not usable."""


def today_string() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def load_data(path: Path) -> dict:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, list):
        return {"expressions": raw}
    if not isinstance(raw, dict) or not isinstance(raw.get("expressions"), list):
        raise DataError("expressions.json must be an object with an expressions array")
    return raw


def save_data(path: Path, data: dict) -> None:
    ordered = dict(data)
    ordered["expressions"] = [order_item(item) for item in data["expressions"]]
    path.write_text(json.dumps(ordered, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def order_item(item: dict) -> dict:
    ordered = {}
    for key in KEY_ORDER:
        if key not in item:
            continue
        value = item[key]
        if value in ("", None) and key in ("example", "notes"):
            continue
        if key == "level" and value in ("", None):
            continue
        if key == "tags" and not value:
            continue
        ordered[key] = value
    for key, value in item.items():
        if key not in ordered:
            ordered[key] = value
    return ordered


def slugify(text: str) -> str:
    text = text.lower().replace("'", "").replace("’", "")
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    text = re.sub(r"-{2,}", "-", text)
    if len(text) > 80:
        trimmed = text[:80].rstrip("-")
        if "-" in trimmed:
            trimmed = trimmed.rsplit("-", 1)[0]
        text = trimmed.strip("-")
    return text or "expr"


def english_key(text: str) -> str:
    text = text.lower().replace("’", "'")
    text = re.sub(r"[^a-z0-9']+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def parse_added(value: str) -> str:
    try:
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError as exc:
        raise DataError(f"added must be YYYY-MM-DD, got {value!r}") from exc
    return value


def normalize_level(value: object) -> int | None:
    if value in ("", None):
        return None
    if isinstance(value, bool):
        raise DataError("level must be an integer from 1 to 5")
    if isinstance(value, float):
        if not value.is_integer():
            raise DataError(f"level must be an integer from 1 to 5, got {value!r}")
        value = int(value)
    if isinstance(value, str):
        text = value.strip()
        if not re.fullmatch(r"[1-5]", text):
            raise DataError(f"level must be an integer from 1 to 5, got {value!r}")
        return int(text)
    if isinstance(value, int):
        if value < 1 or value > 5:
            raise DataError(f"level must be an integer from 1 to 5, got {value!r}")
        return value
    raise DataError(f"level must be an integer from 1 to 5, got {value!r}")


def normalize_tags(value: object) -> list[str] | None:
    if value in ("", None):
        return None
    if isinstance(value, str):
        parts = value.split(",")
    elif isinstance(value, list):
        parts = value
    else:
        raise DataError("tags must be a list of strings")
    tags: list[str] = []
    for part in parts:
        if not isinstance(part, str):
            raise DataError("tags must be a list of strings")
        tag = re.sub(r"\s+", " ", part).strip()
        if not tag:
            continue
        if len(tag) > 24 or any(char in tag for char in ",\n\r\t"):
            raise DataError(f"tag must be 24 characters or fewer, got {tag!r}")
        if tag not in tags:
            tags.append(tag)
    return tags or None


def normalize_new_item(raw: dict, used_ids: set[str], today: str) -> dict:
    if not isinstance(raw, dict):
        raise DataError("each expression must be a JSON object")
    english = re.sub(r"\s+", " ", str(raw.get("english") or "").strip())
    korean = re.sub(r"\s+", " ", str(raw.get("korean") or "").strip())
    example = re.sub(r"\s+", " ", str(raw.get("example") or "").strip())
    notes = re.sub(r"\s+", " ", str(raw.get("notes") or "").strip())
    if not english or not LATIN_RE.search(english):
        raise DataError(f"english must contain a Latin sentence, got {english!r}")
    if not korean or not HANGUL_RE.search(korean):
        raise DataError(f"korean must contain Hangul, got {korean!r}")
    if len(english) > 180 or len(korean) > 180:
        raise DataError("english and korean must be 180 characters or fewer")
    if len(example) > 240 or len(notes) > 240:
        raise DataError("example and notes must be 240 characters or fewer")

    requested = str(raw.get("id") or "").strip()
    base = requested or slugify(english)
    if not SLUG_RE.match(base):
        raise DataError(
            f"id must be lowercase letters, numbers, and hyphens, got {base!r}"
        )
    item_id = base
    if item_id in used_ids:
        if requested:
            raise DataError(f"id already exists: {requested}")
        number = 2
        while f"{base}-{number}" in used_ids:
            number += 1
        item_id = f"{base}-{number}"

    added = str(raw.get("added") or today).strip()
    item = {
        "id": item_id,
        "english": english,
        "korean": korean,
        "added": parse_added(added),
    }
    if example:
        item["example"] = example
    if notes:
        item["notes"] = notes
    level = normalize_level(raw.get("level"))
    tags = normalize_tags(raw.get("tags"))
    if level is not None:
        item["level"] = level
    if tags:
        item["tags"] = tags
    for key, value in raw.items():
        if key not in item and key not in ("id", "english", "korean", "example", "notes", "added", "level", "tags"):
            item[key] = value
    return order_item(item)


def append_expressions(data: dict, raw_items: list[dict], today: str | None = None) -> list[dict]:
    today = today or today_string()
    expressions = data.setdefault("expressions", [])
    used_ids = {str(item.get("id")) for item in expressions}
    used_english = {english_key(str(item.get("english") or "")) for item in expressions}
    added = []
    for raw in raw_items:
        item = normalize_new_item(raw, used_ids, today)
        key = english_key(item["english"])
        if key in used_english:
            raise DataError(f"duplicate english sentence: {item['english']}")
        expressions.append(item)
        used_ids.add(item["id"])
        used_english.add(key)
        added.append(item)
    return added


def read_new_items(path: Path) -> list[dict]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict) and isinstance(raw.get("expressions"), list):
        return raw["expressions"]
    if isinstance(raw, dict):
        return [raw]
    if isinstance(raw, list):
        return raw
    raise DataError("--file must contain an object, a list, or {expressions: [...]}")


def bump_cache(text: str) -> str:
    def replace(match: re.Match) -> str:
        return f"{match.group(1)}{int(match.group(2)) + 1}{match.group(3)}"

    updated, count = VERSION_RE.subn(replace, text, count=1)
    if count != 1:
        raise DataError('Could not find const VERSION = "N" in sw.js')
    return updated


def bump_cache_file(path: Path) -> str:
    updated = bump_cache(path.read_text(encoding="utf-8"))
    path.write_text(updated, encoding="utf-8")
    match = VERSION_RE.search(updated)
    return match.group(2) if match else "?"


def load_sources(path: Path) -> dict:
    if not path.is_file():
        return {}
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise DataError("audio/sources.json must be an object of id -> english")
    return {str(key): str(value) for key, value in raw.items()}


def save_sources(path: Path, sources: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    ordered = dict(sorted(sources.items()))
    path.write_text(json.dumps(ordered, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
