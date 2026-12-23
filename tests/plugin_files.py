"""The shipped plugin's files, as the tests read them."""
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QML = {p.name: p.read_text() for p in sorted(ROOT.glob("*.qml"))}
CODE = {name: re.sub(r"(?m)(^|\s)//.*$", "", text) for name, text in QML.items()}
MODEL = (ROOT / "Model.js").read_text()
STRINGS = json.loads((ROOT / "i18n/en.json").read_text())
MANIFEST = json.loads((ROOT / "manifest.json").read_text())


def tracked():
    out = subprocess.run(["git", "ls-files", "-co", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True, check=True)
    return [ROOT / line for line in out.stdout.splitlines() if (ROOT / line).is_file()]


def constant(name):
    return int(re.search(r"\b%s = (\d+)" % name, MODEL).group(1))
