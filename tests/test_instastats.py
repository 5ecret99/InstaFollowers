import io
import sys
import tempfile
import unittest
import zipfile
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import InstaStats  # noqa: E402

FX = Path(__file__).parent / "fixtures"


class InstaStatsTest(unittest.TestCase):
    def names(self, accounts):
        return sorted(a["username"] for a in accounts)

    def test_json_folder(self):
        lists, _ = InstaStats.load_export([FX / "json"])
        groups = InstaStats.analyze(lists["followers"], lists["following"])
        self.assertEqual(self.names(groups["unfollowers"]), ["celebrity", "old.format"])
        self.assertEqual(self.names(groups["fans"]), ["fan.only"])

    def test_html_files(self):
        lists, _ = InstaStats.load_export([FX / "html" / "followers_1.html", FX / "html" / "following.html"])
        groups = InstaStats.analyze(lists["followers"], lists["following"])
        self.assertEqual(self.names(groups["unfollowers"]), ["celebrity"])

    def test_zip_and_csv(self):
        with tempfile.TemporaryDirectory() as tmp:
            zpath = Path(tmp) / "export.zip"
            with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
                for name in ("followers_1.json", "following.json"):
                    z.write(FX / "json" / name, f"connections/followers_and_following/{name}")
            out = Path(tmp) / "out.csv"
            with redirect_stdout(io.StringIO()) as buf:
                code = InstaStats.main([str(zpath), "--csv", str(out)])
            self.assertEqual(code, 0)
            self.assertIn("Not following back: 2", buf.getvalue())
            self.assertIn("celebrity", out.read_text())


if __name__ == "__main__":
    unittest.main()
