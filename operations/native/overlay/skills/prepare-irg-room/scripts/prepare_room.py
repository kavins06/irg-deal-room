"""Build an internal IRG proposal without network access or credentials."""
import base64
import json
from pathlib import Path
import re
import sys
import unicodedata

TEMPLATES = json.loads((Path(__file__).resolve().parents[1] / "references" / "templates.json").read_text(encoding="utf-8"))
COVERS = ("hero", "campus", "hall", "plant", "substation")


def clean(value, limit, label):
    if not isinstance(value, str) or re.search(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", value):
        raise ValueError("Use single-line text for the " + label + ".")
    value = " ".join(unicodedata.normalize("NFC", value).split())
    if not value or len(value.encode("utf-16-le")) > limit * 2:
        raise ValueError(f"Use 1–{limit} characters for the {label}.")
    return value


def prepare(args):
    if not isinstance(args, dict) or set(args) - {"name", "folders", "cover", "template", "welcome"}:
        raise ValueError("Use only project setup fields. Leave out files and invitations.")
    template = args.get("template", "general")
    if not isinstance(template, str) or template not in TEMPLATES:
        raise ValueError("Choose a listed room template.")
    preset = TEMPLATES[template]
    names = args.get("folders", preset["folders"])
    if not isinstance(names, list) or len(names) > 12:
        raise ValueError("Use up to 12 folder names.")
    folders = []
    keys = set()
    for index, raw in enumerate(names, start=1):
        label = clean(raw, 60, "folder name")
        key = re.sub("[^a-z0-9]+", " ", label.lower()).strip()
        if not key or "/" in label or "\\" in label or key in keys:
            raise ValueError("Use distinct folder names with letters or numbers and no slashes.")
        keys.add(key)
        folders.append(f"{index:02} {label}")
    cover = args.get("cover", preset["cover"])
    if cover not in COVERS:
        raise ValueError("Choose an IRG cover.")
    welcome = args.get("welcome", "")
    data = {
        "name": clean(args.get("name"), 90, "project name"),
        "folders": folders,
        "cover": cover,
        "welcome": "" if welcome == "" else clean(welcome, 220, "welcome"),
    }
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    fragment = base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")
    return {
        "status": "awaiting_admin_review",
        "project": data["name"],
        "folders": data["folders"],
        "cover": data["cover"],
        "welcome": data["welcome"],
        "review_url": "https://dealroom.irgdata.com/access#setup/" + fragment,
        "document_checks": preset["checks"],
    }


if __name__ == "__main__":
    try:
        print(json.dumps(prepare(json.loads(sys.stdin.read(24001))), ensure_ascii=False))
    except (ValueError, UnicodeError, RecursionError) as exc:
        print(json.dumps({"error": str(exc) if type(exc) is ValueError else "Use a valid JSON object."}))
        raise SystemExit(1)
