"""Rules about a half-typed task, and about the shell commands."""
import re
import unittest

from plugin_files import ROOT, CODE, QML, constant


class Capture(unittest.TestCase):
    def test_the_field_stops_where_the_model_does(self):
        limit = constant("NAME_MAX")
        self.assertIn("maximumLength: %s" % limit, CODE["CaptureView.qml"])
        self.assertIn("nameMax: %s\n" % limit, CODE["DumpView.qml"])

    def test_a_draft_reaches_the_service_once_and_is_never_logged(self):
        code = CODE["CaptureView.qml"]
        self.assertEqual(re.findall(r"svc\.(\w+)\(", code), ["apply"])
        body = code[code.index("function commit()"):code.index("function run(")]
        self.assertIn("svc.apply(", body)
        for name in QML:
            self.assertNotRegex(CODE[name], r"console\.\w+\([^)]*(draft|\.name|nameField|input\.|editor)", name)

    def test_closing_drops_the_draft_and_losing_the_keyboard_does_not(self):
        code = CODE["Panel.qml"]
        self.assertRegex(code, r"function reset\(\) \{[^}]*captureView\.discard\(\)[^}]*dumpView\.discard\(\)[^}]*rateView\.discard\(\)")
        self.assertRegex(code, r"onVisibleChanged: \{\s*if \(visible \|\| !loadedContent\) return\s*loadedContent\.reset\(\)")
        self.assertRegex(code, r"onWindowActiveChanged: if \(!windowActive\) cancelHold\(\)\n")

    def test_shell_commands_take_nothing_and_give_nothing_away(self):
        bar = CODE["BarWidget.qml"]
        ipc = bar[bar.index("ShellIpc {"):bar.index("function toggleName()")]
        self.assertEqual(sorted(re.findall(r"function (\w+)\(\)", ipc)), ["capture", "close", "dump", "open", "reload", "toggle"])
        self.assertEqual(ipc.count("function "), 6 + ipc.count("function(w)"))
        self.assertNotIn(".name", ipc)

    def test_the_helpers_output_is_counted_as_it_arrives(self):
        for stream in ("stdout", "stderr"):
            self.assertRegex(CODE["Service.qml"], stream + r': SplitParser \{\s*splitMarker: ""\s*;?\s*onRead: function\(data\) \{[^}]*root\._count\(data\)')
        helper = (ROOT / "helper/next-task-store").read_text()
        self.assertIn("OUT_CAP = 3 * CAP + 4096", helper)
        self.assertIn("outputCap: 3 * 1048576 + 8192", CODE["Service.qml"])


if __name__ == "__main__":
    unittest.main()
