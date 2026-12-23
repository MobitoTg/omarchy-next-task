"""The manifest, as `omarchy plugin add` checks it, and what the marketplace looks at in every file."""
import re
import shutil
import subprocess
import unittest
from pathlib import Path

from plugin_files import MANIFEST, ROOT, tracked


class Manifest(unittest.TestCase):
    def test_entry_points_exist_for_every_kind(self):
        self.assertEqual(MANIFEST["id"], "mbito.next-task")
        self.assertEqual(sorted(MANIFEST["kinds"]), ["bar-widget", "service"])
        self.assertEqual(sorted(MANIFEST["entryPoints"]), ["barWidget", "service"])
        for f in MANIFEST["entryPoints"].values():
            self.assertTrue((ROOT / f).is_file(), f)

    def test_display_name(self):
        self.assertEqual(MANIFEST["name"], "Next Task")
        self.assertEqual(MANIFEST["barWidget"]["displayName"], "Next Task")

    def test_what_the_shell_requires(self):
        self.assertEqual(MANIFEST["schemaVersion"], 1)
        for field in ("id", "name", "version", "author", "description"):
            self.assertTrue(MANIFEST[field].strip(), field)
        self.assertRegex(MANIFEST["version"], r"^\d+\.\d+\.\d+$")
        self.assertIn(MANIFEST["barWidget"]["defaultSection"], ("left", "center", "right"))
        self.assertFalse(MANIFEST["barWidget"]["allowMultiple"])

    @unittest.skipUnless(shutil.which("omarchy-plugin-validate"), "needs Omarchy")
    def test_omarchy_accepts_it(self):
        r = subprocess.run(["omarchy-plugin-validate", str(ROOT)], capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stderr), (0, ""))


class Files(unittest.TestCase):
    TEXT = [f for f in tracked() if f.suffix not in (".png", ".gif")]

    def test_words_and_names_the_marketplace_scanner_stops_on(self):
        for f in tracked():
            self.assertNotRegex(f.name.lower(), r"setup|install")
            if f.suffix not in (".png", ".gif") and f != Path(__file__).resolve():
                self.assertNotRegex(f.read_text().lower(), r"\bsudo\b", str(f))

    def test_no_links(self):
        self.assertEqual([f for f in tracked() if f.is_symlink()], [])

    def test_nothing_personal(self):
        for f in self.TEXT:
            self.assertNotRegex(f.read_text(), r"/home/\w|/Users/\w|[\w.]+@(?!import)[\w-]+\.(com|org|net|io)\b", str(f))

    def test_the_license_is_the_one_the_manifest_names(self):
        text = (ROOT / "LICENSE").read_text()
        self.assertEqual(MANIFEST["license"], "MIT")
        self.assertTrue(text.startswith("MIT License\n\nCopyright (c) 2026 mbito\n"))


if __name__ == "__main__":
    unittest.main()
