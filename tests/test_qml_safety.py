"""The rules that keep a task name inert and the plugin quiet and offline."""
import re
import unittest

from plugin_files import CODE, MODEL, ROOT, constant


class Safety(unittest.TestCase):
    def test_plain_text_is_the_only_text(self):
        self.assertIn("textFormat: Text.PlainText", CODE["PlainText.qml"])
        for name, code in CODE.items():
            if name != "PlainText.qml":
                self.assertNotRegex(code, r"(?<![\w.])(Text|Label|TextEdit|TextArea)\s*\{", name)
            self.assertNotRegex(code, r"RichText|StyledText|AutoText|MarkdownText", name)

    def test_names_reach_the_shared_tooltip_only_through_inert(self):
        bar = CODE["BarWidget.qml"]
        tip = bar[bar.index("tooltipText:"):bar.index("onPressed:")]
        self.assertIn("Model.fold(Model.inert(root.task.name), 48)", tip)
        self.assertEqual(tip.count("task.name"), 1)

    def test_a_placeholder_never_holds_a_name(self):
        for name, code in CODE.items():
            for value in re.findall(r"placeholderText:(.*)", code):
                self.assertRegex(value, r'strings\.t\("[\w.]+"\)|^\s*""\s*$', name)
                self.assertNotIn("task", value.replace("capture.", ""), name)

    def test_no_network_no_shell_no_links(self):
        for name, code in CODE.items():
            self.assertNotRegex(code, r"XMLHttpRequest|WebSocket|\bSocket\b|https?://|openUrl|bar\.run\(|execDetached", name)

    def test_nothing_ticks_while_idle(self):
        for name, code in CODE.items():
            self.assertNotRegex(code, r"Timer\s*\{[^}]*running:\s*true", name)

    def test_only_the_service_runs_a_process(self):
        self.assertEqual([n for n, c in CODE.items() if re.search(r"\bProcess\s*\{", c)], ["Service.qml"])

    def test_the_helper_and_the_model_agree_on_the_file(self):
        helper = (ROOT / "helper/next-task-store").read_text()
        version = re.search(r"\bSCHEMA_VERSION = (\d+)", helper)
        self.assertEqual(int(version.group(1)), constant("SCHEMA_VERSION"))


if __name__ == "__main__":
    unittest.main()
