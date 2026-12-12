#!/usr/bin/env bash
# Pull an Arti design-system artifact's VFS files into a local directory and print
# a JSON summary of extractable, fixtures, and workbenchOnly paths from design-spec.json.
# Compatible with macOS bash 3.2+.

set -euo pipefail

usage() {
  cat >&2 <<'EOF'
Usage: extract-artifact.sh <artifact-id-or-share-url> [--out <dir>] [--version <n|latest>]

Examples:
  bash scripts/extract-artifact.sh art_01HXYZ... --out /tmp/arti-design-extract
  bash scripts/extract-artifact.sh https://arti.example.com/s/my-design-slug --out /tmp/arti-design-extract
EOF
  exit 1
}

INPUT=""
OUT_DIR="/tmp/arti-design-extract"
VERSION_REF="latest"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --out|-o)
      [ "$#" -ge 2 ] || usage
      OUT_DIR="$2"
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

# Require python3 or node for safe JSON parsing and URL path encoding.
JSON_TOOL=""
if command -v python3 >/dev/null 2>&1; then
  JSON_TOOL="python3"
elif command -v node >/dev/null 2>&1; then
  JSON_TOOL="node"
else
  echo "Error: python3 or node is required to parse Arti API responses." >&2
  exit 1
fi

# Classify input: public share URL/slug vs. artifact ID.
MODE="artifact"
TARGET_ID="$INPUT"
API_URL="${ARTI_API_URL:-}"

case "$INPUT" in
  http://*|https://*)
    # Extract origin if ARTI_API_URL not set
    if [ -z "$API_URL" ]; then
      API_URL="$(printf '%s' "$INPUT" | sed -E 's#^(https?://[^/]+).*$#\1#')"
    fi
    case "$INPUT" in
      */v1/public/shares/*)
        MODE="share"
        TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/v1/public/shares/([^/?#]+).*$#\1#')"
        ;;
      */s/*)
        MODE="share"
        TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/s/([^/?#]+).*$#\1#')"
        ;;
      */share/*)
        MODE="share"
        TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/share/([^/?#]+).*$#\1#')"
        ;;
      */artifacts/*)
        MODE="artifact"
        TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/artifacts/([^/?#]+).*$#\1#')"
        ;;
      *)
        MODE="share"
        TARGET_ID="$(printf '%s' "$INPUT" | sed -E 's#^.*/([^/?#]+)/?$#\1#')"
        ;;
    esac
    ;;
  share:*)
    MODE="share"
    TARGET_ID="${INPUT#share:}"
    ;;
esac

API_URL="${API_URL%/}"
mkdir -p "$OUT_DIR"

FETCH_METHOD=""

# Preferred path for authenticated artifact IDs: arti CLI `pull`.
if [ "$MODE" = "artifact" ] && command -v arti >/dev/null 2>&1; then
  if [ "$VERSION_REF" != "latest" ]; then
    arti pull "$TARGET_ID" "$OUT_DIR" --version "$VERSION_REF" >/dev/null
  else
    arti pull "$TARGET_ID" "$OUT_DIR" >/dev/null
  fi
  FETCH_METHOD="arti-cli"
else
  if [ -z "$API_URL" ]; then
    echo "Error: ARTI_API_URL must be set when pulling without the arti CLI or a full URL." >&2
    exit 1
  fi
  command -v curl >/dev/null 2>&1 || { echo "Error: curl is required." >&2; exit 1; }

  TMP_META="$(mktemp)"
  trap 'rm -f "$TMP_META"' EXIT

  CURL_AUTH_ARGS=""
  if [ -n "${ARTI_API_KEY:-}" ]; then
    CURL_AUTH_ARGS="Authorization: Bearer ${ARTI_API_KEY}"
  fi

  if [ "$MODE" = "share" ]; then
    FETCH_METHOD="curl-public-share"
    META_URL="${API_URL}/v1/public/shares/${TARGET_ID}"
    curl -fsSL "$META_URL" -o "$TMP_META"
  else
    FETCH_METHOD="curl-api"
    META_URL="${API_URL}/v1/artifacts/${TARGET_ID}?includeFiles=true"
    if [ -n "$CURL_AUTH_ARGS" ]; then
      curl -fsSL -H "$CURL_AUTH_ARGS" "$META_URL" -o "$TMP_META"
    else
      curl -fsSL "$META_URL" -o "$TMP_META"
    fi
  fi

  # Extract file list & download each file (or write inline content if present).
  if [ "$JSON_TOOL" = "python3" ]; then
    python3 - "$TMP_META" "$OUT_DIR" "$MODE" "$API_URL" "$TARGET_ID" "$VERSION_REF" <<'PYEOF'
import json, os, sys, urllib.parse, urllib.request

meta_path, out_dir, mode, api_url, target_id, version_ref = sys.argv[1:7]
with open(meta_path, "r", encoding="utf-8") as fh:
    data = json.load(fh)

files = data.get("files") or []
version_num = version_ref
if version_num == "latest":
    v = data.get("latestVersion") or data.get("version") or {}
    version_num = str(v.get("versionNumber", "latest"))

api_key = os.environ.get("ARTI_API_KEY", "")

for entry in files:
    rel_path = entry.get("path")
    if not rel_path:
        continue
    norm_rel = os.path.normpath(rel_path).lstrip("/")
    if norm_rel.startswith(".."):
        raise SystemExit(f"Refusing unsafe path: {rel_path}")
    dest = os.path.join(out_dir, norm_rel)
    os.makedirs(os.path.dirname(dest), exist_ok=True)

    if isinstance(entry.get("content"), str):
        with open(dest, "w", encoding="utf-8") as out:
            out.write(entry["content"])
        continue

    encoded_path = "/".join(urllib.parse.quote(seg, safe="") for seg in norm_rel.split("/"))
    if mode == "share":
        url = f"{api_url}/v1/public/shares/{urllib.parse.quote(target_id, safe='')}/files/{encoded_path}"
        req = urllib.request.Request(url)
    else:
        url = f"{api_url}/v1/artifacts/{urllib.parse.quote(target_id, safe='')}/versions/{urllib.parse.quote(version_num, safe='')}/files/{encoded_path}"
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        req = urllib.request.Request(url, headers=headers)

    with urllib.request.urlopen(req) as resp, open(dest, "wb") as out:
        out.write(resp.read())
PYEOF
  else
    node - "$TMP_META" "$OUT_DIR" "$MODE" "$API_URL" "$TARGET_ID" "$VERSION_REF" <<'JSEOF'
const fs = require("fs");
const path = require("path");

const [metaPath, outDir, mode, apiUrl, targetId, versionRef] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(metaPath, "utf8"));
const files = Array.isArray(data.files) ? data.files : [];
const vObj = data.latestVersion || data.version || {};
const versionNum = versionRef === "latest" ? String(vObj.versionNumber || "latest") : versionRef;
const apiKey = process.env.ARTI_API_KEY || "";

(async () => {
  for (const entry of files) {
    if (!entry || typeof entry.path !== "string") continue;
    const normRel = path.posix.normalize(entry.path).replace(/^\/+/, "");
    if (normRel.startsWith("..")) throw new Error(`Refusing unsafe path: ${entry.path}`);
    const dest = path.join(outDir, normRel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });

    if (typeof entry.content === "string") {
      fs.writeFileSync(dest, entry.content, "utf8");
      continue;
    }

    const encodedPath = normRel.split("/").map(encodeURIComponent).join("/");
    const url = mode === "share"
      ? `${apiUrl}/v1/public/shares/${encodeURIComponent(targetId)}/files/${encodedPath}`
      : `${apiUrl}/v1/artifacts/${encodeURIComponent(targetId)}/versions/${encodeURIComponent(versionNum)}/files/${encodedPath}`;
    const headers = mode !== "share" && apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(dest, buf);
  }
})().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
JSEOF
  fi
fi

# Print JSON summary listing extractable, fixtures, and workbenchOnly from design-spec.json.
if [ "$JSON_TOOL" = "python3" ]; then
  python3 - "$OUT_DIR" "$FETCH_METHOD" "$MODE" "$TARGET_ID" <<'PYEOF'
import json, os, sys

out_dir, method, mode, target_id = sys.argv[1:5]
spec_path = os.path.join(out_dir, "design-spec.json")

all_files = []
for root, _, filenames in os.walk(out_dir):
    for name in sorted(filenames):
        if name == "arti.json":
            continue
        rel = os.path.relpath(os.path.join(root, name), out_dir).replace(os.sep, "/")
        all_files.append(rel)
all_files.sort()

extractable, fixtures, workbench_only = [], [], []
has_spec = os.path.isfile(spec_path)

if has_spec:
    with open(spec_path, "r", encoding="utf-8") as fh:
        spec = json.load(fh)
    files_obj = spec.get("files") if isinstance(spec.get("files"), dict) else spec
    extractable = list(files_obj.get("extractable") or [])
    fixtures = list(files_obj.get("fixtures") or [])
    workbench_only = list(files_obj.get("workbenchOnly") or [])
else:
    for f in all_files:
        if f == "App.tsx" or f.startswith("workbench/"):
            workbench_only.append(f)
        elif f.startswith("data/"):
            fixtures.append(f)
        else:
            extractable.append(f)

summary = {
    "ok": True,
    "method": method,
    "mode": mode,
    "target": target_id,
    "outDir": os.path.abspath(out_dir),
    "hasDesignSpec": has_spec,
    "extractable": extractable,
    "fixtures": fixtures,
    "workbenchOnly": workbench_only,
    "downloadedFiles": all_files,
}
print(json.dumps(summary, indent=2))
PYEOF
else
  node - "$OUT_DIR" "$FETCH_METHOD" "$MODE" "$TARGET_ID" <<'JSEOF'
const fs = require("fs");
const path = require("path");

const [outDir, method, mode, targetId] = process.argv.slice(2);
const specPath = path.join(outDir, "design-spec.json");

const allFiles = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name !== "arti.json") {
      allFiles.push(path.relative(outDir, full).split(path.sep).join("/"));
    }
  }
}
walk(outDir);
allFiles.sort();

let extractable = [];
let fixtures = [];
let workbenchOnly = [];
const hasSpec = fs.existsSync(specPath);

if (hasSpec) {
  const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
  const filesObj = spec.files && typeof spec.files === "object" ? spec.files : spec;
  extractable = Array.isArray(filesObj.extractable) ? filesObj.extractable : [];
  fixtures = Array.isArray(filesObj.fixtures) ? filesObj.fixtures : [];
  workbenchOnly = Array.isArray(filesObj.workbenchOnly) ? filesObj.workbenchOnly : [];
} else {
  for (const f of allFiles) {
    if (f === "App.tsx" || f.startsWith("workbench/")) workbenchOnly.push(f);
    else if (f.startsWith("data/")) fixtures.push(f);
    else extractable.push(f);
  }
}

console.log(JSON.stringify({
  ok: true,
  method,
  mode,
  target: targetId,
  outDir: path.resolve(outDir),
  hasDesignSpec: hasSpec,
  extractable,
  fixtures,
  workbenchOnly,
  downloadedFiles: allFiles,
}, null, 2));
JSEOF
fi
