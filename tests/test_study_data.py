import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import study_data


class StudyDataTest(unittest.TestCase):
    def test_append_and_reject_duplicates(self):
        data = {"expressions": []}
        added = study_data.append_expressions(
            data,
            [{"english": "See you tomorrow.", "korean": "내일 봐요.", "notes": "헤어질 때"}],
            today="2026-12-01",
        )
        self.assertEqual(added[0]["id"], "see-you-tomorrow")
        self.assertEqual(added[0]["added"], "2026-12-01")
        self.assertEqual(added[0]["notes"], "헤어질 때")
        self.assertNotIn("example", added[0])
        with self.assertRaises(study_data.DataError):
            study_data.append_expressions(
                data,
                [{"english": "See you tomorrow!", "korean": "내일 봐요."}],
                today="2026-12-01",
            )

    def test_file_shapes_and_cache_bump(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            single = folder / "one.json"
            single.write_text(
                json.dumps({"english": "What time is it?", "korean": "몇 시예요?"}),
                encoding="utf-8",
            )
            items = study_data.read_new_items(single)
            self.assertEqual(len(items), 1)
            sw = folder / "sw.js"
            sw.write_text('const VERSION = "3";\nconst CACHE = `maeil-english-${VERSION}`;\n', encoding="utf-8")
            version = study_data.bump_cache_file(sw)
            self.assertEqual(version, "4")
            self.assertIn('const VERSION = "4";', sw.read_text(encoding="utf-8"))

    def test_level_and_tags(self):
        data = {"expressions": []}
        added = study_data.append_expressions(
            data,
            [{
                "english": "I'm sick of coffee.",
                "korean": "커피 지긋지긋해 / 질렸어.",
                "level": 1,
                "tags": ["감정", "음식", "음식"],
                "notes": "커피를 그만 마시고 싶을 때",
            }],
            today="2026-11-30",
        )
        self.assertEqual(added[0]["id"], "im-sick-of-coffee")
        self.assertEqual(added[0]["level"], 1)
        self.assertEqual(added[0]["tags"], ["감정", "음식"])
        self.assertIn(" / ", added[0]["korean"])
        self.assertEqual(
            list(added[0]),
            ["id", "english", "korean", "notes", "added", "level", "tags"],
        )
        with self.assertRaises(study_data.DataError):
            study_data.normalize_new_item(
                {"english": "Hello.", "korean": "안녕하세요.", "level": 6},
                set(),
                "2026-11-30",
            )
        tagged = study_data.normalize_new_item(
            {"english": "I'm starving.", "korean": "배고파 죽겠어.", "tags": "음식, 감정"},
            set(),
            "2026-11-30",
        )
        self.assertEqual(tagged["tags"], ["음식", "감정"])
        self.assertNotIn("level", tagged)
        long_sentence = "I'm craving oily food, but I'm working out, so I'm having chicken breast."
        long_item = study_data.normalize_new_item(
            {"english": long_sentence, "korean": "기름진 음식이 당기는데, 운동 중이라 닭가슴살 먹을 거야.", "level": 3, "tags": ["음식"]},
            set(),
            "2026-11-30",
        )
        self.assertEqual(
            long_item["id"],
            "im-craving-oily-food-but-im-working-out-so-im-having-chicken-breast",
        )

    def test_slug_rejects_path_tricks(self):
        with self.assertRaises(study_data.DataError):
            study_data.normalize_new_item(
                {"id": "../etc/passwd", "english": "Hello.", "korean": "안녕하세요."},
                set(),
                "2026-11-30",
            )


if __name__ == "__main__":
    unittest.main()
