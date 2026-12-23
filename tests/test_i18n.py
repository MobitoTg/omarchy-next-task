"""The language files: every string used exists, every string that exists is used, and none can trip up a translation."""
import json
import re
import unittest

from plugin_files import CODE, ROOT, STRINGS, constant

# English ships. The sandbox's Arabic one is for looking at the layout, but it has to fit the same rules.
CATALOGS = {p.name: json.loads(p.read_text()) for p in [*sorted((ROOT / "i18n").glob("*.json")), *ROOT.glob("tools/sandbox/ar.json")]}
PLURALS = {"zero", "one", "two", "few", "many", "other"}


def forms(value):
    return list(value.values()) if isinstance(value, dict) else [value]


class Strings(unittest.TestCase):
    PREFIX = r'"((?:focus|rating|bar|notice|error|capture|dump|rate)\.\w*)"'

    def used(self):
        keys = {k for text in CODE.values() for k in re.findall(self.PREFIX, text)}
        # "error." + {...}[code]: the endings are the values of the table that follows.
        table = re.search(r'"error\." \+ \(\{(.*?)\}\[errorCode\] \|\| "(\w+)"', CODE["Service.qml"], re.S)
        built = {"error." + v for v in re.findall(r':\s*"(\w+)"', table.group(1))} | {"error." + table.group(2)}
        return {k for k in keys if not k.endswith(".")} | built, {k for k in keys if k.endswith(".")}

    def test_every_key_used_exists(self):
        whole, prefixes = self.used()
        self.assertEqual(whole - set(STRINGS), set())
        for p in prefixes:
            self.assertTrue(any(k.startswith(p) for k in STRINGS), p)

    def test_built_keys_exist(self):
        for k in ("focus.zeroNew", "focus.zeroEmptied", "focus.zeroWaiting", "notice.lossy", "notice.saveFailed",
                  "dump.plenty", "dump.lots",
                  "rating.high", "rating.medium", "rating.low"):
            self.assertIn(k, STRINGS)

    def test_no_key_is_left_over(self):
        whole, prefixes = self.used()
        left = [k for k in STRINGS if k not in whole and not any(k.startswith(p) for p in prefixes)]
        self.assertEqual(left, [])

    def test_values_are_plain_sentences(self):
        for name, catalog in CATALOGS.items():
            for k, v in catalog.items():
                if isinstance(v, dict):
                    self.assertLessEqual(set(v), PLURALS, k)
                    self.assertLessEqual({"one", "other"} if name == "en.json" else {"other"}, set(v), k)
                for text in forms(v):
                    self.assertIsInstance(text, str)
                    self.assertTrue(text.strip(), k)
                    self.assertNotRegex(text, r"[<>&!]", k)

    def test_translations_have_the_same_keys_and_places(self):
        for name, catalog in CATALOGS.items():
            self.assertEqual(set(catalog) - set(STRINGS), set(), name)
            for k, v in catalog.items():
                for text in forms(v):
                    self.assertEqual(sorted(re.findall(r"%\d", text)), sorted(re.findall(r"%\d", forms(STRINGS[k])[-1])), (name, k))
        if "ar.json" not in CATALOGS:
            self.skipTest("the layout-check catalogue is not in this copy")
        self.assertEqual(set(CATALOGS["ar.json"]), set(STRINGS))    # or the layout check would show English

    def test_limits_named_in_words_are_the_real_ones(self):
        for name, catalog in CATALOGS.items():
            self.assertIn(str(constant("NAME_MAX")), catalog["capture.limit"], name)
            for k in ("dump.full", "dump.capped"):
                self.assertIn(str(constant("WAITING_CAP")), catalog[k], name)

    def test_no_sentence_is_glued_together(self):
        for name, code in CODE.items():
            for line in code.splitlines():
                self.assertNotRegex(line, r"""\.t\([^()]*\)\s*\+\s*(\w+\.)*t\(""", name)

    def test_no_words_in_the_code(self):
        for name, code in CODE.items():
            for value in re.findall(r"""\b(?:text|tooltipText|placeholderText|tapHint|title|Accessible\.name):\s*(.*)""", code):
                for literal in re.findall(r'"([^"]*)"', value):
                    self.assertNotRegex(literal, r"^(?!(Alt\+|Ctrl\+Z|Esc|Del)$)[A-Z][a-z]+|[a-z]+ [a-z]+", name)


if __name__ == "__main__":
    unittest.main()
