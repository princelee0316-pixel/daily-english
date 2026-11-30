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

    def test_slug_rejects_path_tricks(self):
        with self.assertRaises(study_data.DataError):
            study_data.normalize_new_item(
                {"id": "../etc/passwd", "english": "Hello.", "korean": "안녕하세요."},
                set(),
                "2026-11-30",
            )


if __name__ == "__main__":
    unittest.main()
