#!/usr/bin/env bash
# Package an Arti mockup/design-system artifact (by artifact ID, share URL, or
# local directory) into a clean, showcase-free agent handover bundle directory
# AND .zip archive with an auto-generated AGENT_HANDOVER.md prompt.
# Compatible with macOS bash 3.2+.

set -euo pipefail

usage() {
  cat >&2 <<'EOF'
Usage: package-handover.sh <artifact-id|share-url|local-dir> [--out <dir>] [--slug <name>] [--version <n|latest>]

Examples:
  bash scripts/package-handover.sh art_01HXYZ... --out /tmp/arti-handover --slug checkout-redesign
  bash scripts/package-handover.sh https://arti.example.com/s/my-mockup --out /tmp/arti-handover
  bash scripts/package-handover.sh /tmp/arti-design-extract --out /tmp/arti-handover
EOF
  exit 1
}

INPUT=""
OUT_DIR="/tmp/arti-handover"
SLUG=""
VERSION_REF="latest"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --out|-o)
      [ "$#" -ge 2 ] || usage
      OUT_DIR="$2"
      shift 2
      ;;
    --slug|-s)
      [ "$#" -ge 2 ] || usage
      SLUG="$2"
      shift 2
      ;;
    --version|-v)
      [ "$#" -ge 2 ] || usage
      VERSION_REF="$2"
      shift 2
      ;;
    -h|--help)
      usage
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage
      ;;
    *)
      if [ -z "$INPUT" ]; then
        INPUT="$1"
      else
        echo "Unexpected argument: $1" >&2
        usage
      fi
      shift
      ;;
  esac
done

[ -n "$INPUT" ] || usage

# Require python3 (used for manifest filtering, AGENT_HANDOVER.md generation, and zipfile fallback).
if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is required by package-handover.sh." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
EXTRACT_SCRIPT="${SCRIPT_DIR}/../../design-system-artifact/scripts/extract-artifact.sh"

mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
RAW_DIR="${OUT_DIR}/raw"
BUNDLE_DIR="${OUT_DIR}/bundle"
SOURCE_MODE=""
SRC_DIR=""

if [ -d "$INPUT" ]; then
  SOURCE_MODE="local-dir"
  SRC_DIR="$(cd "$INPUT" && pwd)"
else
  rm -rf "$RAW_DIR"
  mkdir -p "$RAW_DIR"
  if [ -f "$EXTRACT_SCRIPT" ]; then
    SOURCE_MODE="extract-artifact"
    bash "$EXTRACT_SCRIPT" "$INPUT" --out "$RAW_DIR" --version "$VERSION_REF" >/dev/null
  elif command -v arti >/dev/null 2>&1; then
    SOURCE_MODE="arti-cli"
    if [ "$VERSION_REF" != "latest" ]; then
      arti pull "$INPUT" "$RAW_DIR" --version "$VERSION_REF" >/dev/null
    else
      arti pull "$INPUT" "$RAW_DIR" >/dev/null
    fi
  else
    echo "Error: extract-artifact.sh not found at ${EXTRACT_SCRIPT} and arti CLI is not installed." >&2
    exit 1
  fi
  SRC_DIR="$RAW_DIR"
fi

# Derive a clean filesystem slug if not explicitly provided.
if [ -z "$SLUG" ]; then
  SLUG="$(python3 - "$INPUT" "$SRC_DIR" <<'PYEOF'
import json, os, re, sys

raw_input, src_dir = sys.argv[1:3]
candidate = ""
spec_path = os.path.join(src_dir, "design-spec.json")
if os.path.isfile(spec_path):
    try:
        with open(spec_path, "r", encoding="utf-8") as fh:
            spec = json.load(fh)
        candidate = str(spec.get("slug") or spec.get("name") or spec.get("title") or "").strip()
    except Exception:
        candidate = ""

if not candidate:
    cleaned = raw_input.rstrip("/").split("?")[0].split("#")[0]
    candidate = os.path.basename(cleaned) or "mockup"

slug = re.sub(r"[^a-zA-Z0-9._-]+", "-", candidate.lower()).strip("-._")
print(slug or "mockup")
PYEOF
)"
fi

rm -rf "$BUNDLE_DIR"
mkdir -p "$BUNDLE_DIR"

# Copy only extractable + fixture files, strip workbench chrome, and generate AGENT_HANDOVER.md.
MANIFEST_JSON="$(python3 - "$SRC_DIR" "$BUNDLE_DIR" "$SLUG" <<'PYEOF'
import json, os, re, shutil, sys

src_dir, bundle_dir, slug = sys.argv[1:4]
spec_path = os.path.join(src_dir, "design-spec.json")

spec = {}
if os.path.isfile(spec_path):
    with open(spec_path, "r", encoding="utf-8") as fh:
        spec = json.load(fh)

files_obj = spec.get("files") if isinstance(spec.get("files"), dict) else spec
workbench_only = set()
for p in (files_obj.get("workbenchOnly") or []):
    if isinstance(p, str):
        workbench_only.add(os.path.normpath(p).lstrip("/").replace(os.sep, "/"))

explicit_extractable = set()
for p in (files_obj.get("extractable") or []):
    if isinstance(p, str):
        explicit_extractable.add(os.path.normpath(p).lstrip("/").replace(os.sep, "/"))

explicit_fixtures = set()
for p in (files_obj.get("fixtures") or []):
    if isinstance(p, str):
        explicit_fixtures.add(os.path.normpath(p).lstrip("/").replace(os.sep, "/"))

def is_stripped(rel_path):
    if rel_path in ("App.tsx", "arti.json"):
        return True
    if rel_path.startswith("workbench/"):
        return True
    if rel_path in workbench_only:
        return True
    return False

copied_extractable = []
copied_fixtures = []
stripped = []

for root, dirs, filenames in os.walk(src_dir):
    dirs[:] = [d for d in sorted(dirs) if d not in (".git", "node_modules", "__pycache__")]
    for name in sorted(filenames):
        if name == ".DS_Store":
            continue
        full = os.path.join(root, name)
        rel = os.path.relpath(full, src_dir).replace(os.sep, "/")
        if is_stripped(rel):
            stripped.append(rel)
            continue
        dest = os.path.join(bundle_dir, rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.copy2(full, dest)
        if rel in explicit_fixtures or rel.startswith("data/"):
            copied_fixtures.append(rel)
        else:
            copied_extractable.append(rel)

copied_extractable.sort()
copied_fixtures.sort()
stripped.sort()

title = str(spec.get("title") or spec.get("name") or slug)
description = str(spec.get("description") or spec.get("summary") or "Interactive UI mockup and design system exported from Arti.")
screens = spec.get("screens") if isinstance(spec.get("screens"), list) else []

raw_version = spec.get("version")
version = str(raw_version).strip() if isinstance(raw_version, (str, int, float)) and str(raw_version).strip() else ""
version_tag = ""
if version:
    sanitized = re.sub(r"[^a-zA-Z0-9._-]+", "-", version).strip("-._")
    if sanitized:
        if len(sanitized) > 1 and sanitized[0] in ("v", "V") and sanitized[1].isalnum():
            version_tag = "v" + sanitized[1:]
        else:
            version_tag = "v" + sanitized

raw_release_notes = spec.get("releaseNotes")
release_notes = [r for r in raw_release_notes if isinstance(r, (dict, str))] if isinstance(raw_release_notes, list) else []

lines = [
    f"# Agent Handover — {title}",
    "",
    description,
    "",
    "> **Showcase chrome stripped:** `App.tsx`, `workbench/*`, and all `workbenchOnly` paths have been removed. Every file in this bundle is production-extractable or a typed fixture reference.",
    "",
]

if version or release_notes:
    lines.append("## Version & Release Notes")
    lines.append("")
    if version:
        lines.append(f"**Current version:** `{version}`")
        lines.append("")
    for entry in release_notes:
        if isinstance(entry, str):
            text = entry.strip()
            if text:
                lines.append(f"- {text}")
            continue
        entry_ver = str(entry.get("version") or "").strip()
        entry_date = str(entry.get("date") or "").strip()
        entry_summary = str(entry.get("summary") or "").strip()
        heading_parts = []
        if entry_ver:
            heading_parts.append(entry_ver)
        if entry_date:
            heading_parts.append(f"({entry_date})" if heading_parts else entry_date)
        heading = " ".join(heading_parts) or "Release"
        lines.append(f"### {heading}")
        lines.append("")
        if entry_summary:
            lines.append(entry_summary)
            lines.append("")
        changes = entry.get("changes")
        if isinstance(changes, list):
            for c in changes:
                ctext = str(c).strip()
                if ctext:
                    lines.append(f"- {ctext}")
        elif isinstance(changes, str) and changes.strip():
            lines.append(f"- {changes.strip()}")
        breaking = entry.get("breaking")
        if isinstance(breaking, list):
            for b in breaking:
                btext = str(b).strip()
                if btext:
                    lines.append(f"- **Breaking:** {btext}")
        elif isinstance(breaking, str) and breaking.strip():
            lines.append(f"- **Breaking:** {breaking.strip()}")
        if lines and lines[-1] != "":
            lines.append("")

lines.extend([
    "## Stack Integration Checklist",
    "",
    "- [ ] **Tailwind v4:** Drop `tailwind.theme.css` into your main CSS entrypoint (after `@import \"tailwindcss\";`) and import `theme.css`, unwrapping `.ds-stage[data-ds-theme=\"light\"|\"dark\"]` into `:root` and `.dark`.",
    "- [ ] **Tailwind v3:** Map `tokens.json` colors, radii, fonts, and spacing into `tailwind.config.*` (`theme.extend`) and include `:root` / `.dark` custom properties from `theme.css`.",
    "- [ ] **shadcn/ui:** Bridge `--ds-*` tokens to shadcn semantic variables (`--background`, `--foreground`, `--primary`, `--card`, `--border`, `--ring`) and reuse existing `@/components/ui/*` primitives where equivalent.",
    "- [ ] **Plain CSS / CSS Modules:** Import `theme.css` directly and remap `.ds-stage[data-ds-theme=\"light\"|\"dark\"]` selectors to `:root` and `[data-theme=\"dark\"]`.",
    "- [ ] **Component & Screen Porting:**",
    "  - Reconcile `components/*` against the target repo's existing UI kit before adding net-new primitives.",
    "  - Strip all `data-inspect` attributes from ported primitives and screens.",
    "  - Replace imports from `data/fixtures.ts` with real typed props, server data, or query hooks.",
    "  - Convert `@sm:` / `@md:` / `@lg:` container queries to viewport breakpoints (`sm:` / `md:` / `lg:`) where appropriate.",
    "  - Run the target repository's typecheck, lint, and build commands to verify a clean integration.",
    "",
])

if screens:
    lines.append("## Screens in Spec")
    lines.append("")
    for s in screens:
        if isinstance(s, dict):
            sname = s.get("name") or s.get("id") or "Screen"
            sdesc = s.get("description") or s.get("route") or ""
            lines.append(f"- **{sname}**" + (f" — {sdesc}" if sdesc else ""))
        elif isinstance(s, str):
            lines.append(f"- **{s}**")
    lines.append("")

lines.append("## File Inventory")
lines.append("")
lines.append("### Extractable Files")
lines.append("")
if copied_extractable:
    for f in copied_extractable:
        lines.append(f"- `{f}`")
else:
    lines.append("- *(none)*")

lines.append("")
lines.append("### Typed Fixtures (Reference Only — Replace with Real Data)")
lines.append("")
if copied_fixtures:
    for f in copied_fixtures:
        lines.append(f"- `{f}`")
else:
    lines.append("- *(none)*")

lines.append("")

handover_path = os.path.join(bundle_dir, "AGENT_HANDOVER.md")
with open(handover_path, "w", encoding="utf-8") as fh:
    fh.write("\n".join(lines))

all_bundle_files = sorted(["AGENT_HANDOVER.md"] + copied_extractable + copied_fixtures)
print(json.dumps({
    "files": all_bundle_files,
    "strippedFiles": stripped,
    "version": version,
    "versionTag": version_tag,
}))
PYEOF
)"

VERSION_TAG="$(python3 - "$MANIFEST_JSON" <<'PYEOF'
import json, sys
print(json.loads(sys.argv[1]).get("versionTag") or "")
PYEOF
)"

if [ -n "$VERSION_TAG" ]; then
  ZIP_PATH="${OUT_DIR}/${SLUG}-${VERSION_TAG}-handover.zip"
else
  ZIP_PATH="${OUT_DIR}/${SLUG}-handover.zip"
fi
rm -f "$ZIP_PATH"

if command -v zip >/dev/null 2>&1; then
  (cd "$BUNDLE_DIR" && zip -qr "$ZIP_PATH" .)
else
  python3 - "$BUNDLE_DIR" "$ZIP_PATH" <<'PYEOF'
import os, sys, zipfile

bundle_dir, zip_path = sys.argv[1:3]
with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for root, _, filenames in os.walk(bundle_dir):
        for name in sorted(filenames):
            full = os.path.join(root, name)
            rel = os.path.relpath(full, bundle_dir).replace(os.sep, "/")
            zf.write(full, arcname=rel)
PYEOF
fi

python3 - "$BUNDLE_DIR" "$ZIP_PATH" "$SLUG" "$SOURCE_MODE" "$MANIFEST_JSON" <<'PYEOF'
import json, os, sys

bundle_dir, zip_path, slug, source_mode, manifest_raw = sys.argv[1:6]
manifest = json.loads(manifest_raw)
files = manifest["files"]
stripped = manifest["strippedFiles"]

summary = {
    "ok": True,
    "slug": slug,
    "sourceMode": source_mode,
    "bundleDir": os.path.abspath(bundle_dir),
    "zipPath": os.path.abspath(zip_path),
    "fileCount": len(files),
    "files": files,
    "strippedFiles": stripped,
}
version = manifest.get("version") or ""
if version:
    summary["version"] = version
print(json.dumps(summary, indent=2))
PYEOF
